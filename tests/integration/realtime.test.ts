/**
 * Realtime: doorbell events on the private channel, RLS for non-members,
 * presence, reconnection (also in the middle of a draw sequence), version
 * monotonicity (soundness of the client's version guard) and page refresh.
 *
 * Realtime is treated as a doorbell: assertions about game state are made on
 * snapshots (get_room_state) after an event or a bounded wait. Event loss is
 * measured and printed as [metrics] lines, and only "the latest version was
 * eventually seen" is asserted for each subscriber.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { RoomSnapshot } from '../../src/types/contracts'
import {
  assertStackUp,
  cleanupClients,
  closeDb,
  config,
  createRoom,
  draw,
  errCode,
  joinAll,
  q,
  restoreSession,
  roomVersion,
  rpc,
  signIn,
  signInMany,
  sleep,
  stage,
  state,
  subscribeRoom,
  uuid,
  waitFor,
  type Subscription,
  type User,
} from './helpers'

let users: User[] = []

beforeAll(async () => {
  await assertStackUp()
  users = await signInMany(8)
})

afterAll(async () => {
  await cleanupClients()
  await closeDb()
})

const longGame = () => config({ stages: [stage({ pattern_key: 'full', winners_quota: 50, allow_repeat_winner: true })] })

function loss(sub: Subscription, from: number, to: number) {
  const got = new Set(sub.events.map((e) => e.version))
  const missing: number[] = []
  for (let v = from; v <= to; v++) if (!got.has(v)) missing.push(v)
  let outOfOrder = 0
  for (let i = 1; i < sub.events.length; i++) if (sub.events[i].version < sub.events[i - 1].version) outOfOrder++
  return { expected: to - from + 1, received: sub.events.filter((e) => e.version >= from && e.version <= to).length, missing, outOfOrder }
}

const maxVersion = (s: Subscription) => Math.max(0, ...s.events.map((e) => e.version))

describe('realtime: doorbell on the private channel', () => {
  it('members (host, players, TV) receive the version bumps of every draw; latest version always arrives', async () => {
    const host = await signIn()
    const room = await createRoom(host, longGame())
    const players = await joinAll(room.code, users.slice(0, 4))
    const tv = await signIn()
    await rpc(tv, 'join_as_viewer', { p_code: room.code, p_viewer_key: room.viewer_key })
    const members = [host, ...players, tv]
    const subs = await Promise.all(members.map((m) => subscribeRoom(m, room.room_id)))
    expect(subs.map((s) => s.status)).toEqual(Array(members.length).fill('SUBSCRIBED'))

    const v0 = await roomVersion(room.room_id)
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    let seq = 0
    for (let i = 0; i < 20; i++) seq = (await draw(host, room.room_id, seq)).seq
    const vEnd = await roomVersion(room.room_id)
    expect(vEnd).toBe(v0 + 21)
    const allSeen = await waitFor(() => subs.every((s) => maxVersion(s) >= vEnd), 10000)
    const stats = subs.map((s) => loss(s, v0 + 1, vEnd))
    console.info(`[metrics] doorbell, ${members.length} members × 21 mutations: ${JSON.stringify(stats.map((s) => ({ rx: s.received, miss: s.missing.length, ooo: s.outOfOrder })))}`)
    expect(allSeen).toBe(true)
    // after the doorbell, every member's snapshot agrees with the host's
    const snaps = await Promise.all(members.map((m) => state(m, room.room_id)))
    expect(new Set(snaps.map((s) => s.version))).toEqual(new Set([vEnd]))
    expect(new Set(snaps.map((s) => JSON.stringify(s.draws))).size).toBe(1)
    // payload of a draw event carries the new seq/number (the TV can show it immediately after a refetch)
    const last = subs[1].events.filter((e) => e.version === vEnd)
    expect(last.length).toBeGreaterThanOrEqual(1)
    expect(last[last.length - 1].last_draw_seq).toBe(20)
  })

  it('40 subscribed players, 30 draws as fast as possible: every player eventually sees the latest version (loss measured)', async () => {
    const many = await signInMany(40)
    const host = await signIn()
    const room = await createRoom(host, longGame())
    await joinAll(room.code, many)
    const subs = await Promise.all(many.map((m) => subscribeRoom(m, room.room_id)))
    expect(subs.every((s) => s.status === 'SUBSCRIBED')).toBe(true)
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    const v0 = await roomVersion(room.room_id)
    const t0 = Date.now()
    for (let s = 0; s < 30; s++) await draw(host, room.room_id, s)
    const burstMs = Date.now() - t0
    const vEnd = await roomVersion(room.room_id)
    const allSeen = await waitFor(() => subs.every((s) => maxVersion(s) >= vEnd), 15000)
    const stats = subs.map((s) => loss(s, v0 + 1, vEnd))
    const received = stats.reduce((a, x) => a + x.received, 0)
    console.info(
      `[metrics] burst: 30 draws in ${burstMs} ms → ${received}/${stats.length * 30} events delivered to 40 players; ` +
        `latest seen by ${subs.filter((s) => maxVersion(s) >= vEnd).length}/40; out-of-order ${stats.reduce((a, x) => a + x.outOfOrder, 0)}`,
    )
    expect(allSeen).toBe(true)
    await Promise.all(many.map((m) => m.client.removeAllChannels()))
  }, 90_000)

  it('non-member: private channel is refused; a public channel with postgres_changes receives nothing (RLS)', async () => {
    const host = await signIn()
    const room = await createRoom(host, longGame())
    const [member] = await joinAll(room.code, users.slice(0, 1))
    const outsider = await signIn()
    const priv = await subscribeRoom(outsider, room.room_id)
    expect(priv.status).toBe('CHANNEL_ERROR')
    const bad = await subscribeRoom(outsider, room.room_id, { topic: 'room:not-a-uuid' })
    expect(bad.status).toBe('CHANNEL_ERROR')
    const outsiderPublic = await subscribeRoom(outsider, room.room_id, { private: false, topic: `spy-${uuid()}` })
    expect(outsiderPublic.status).toBe('SUBSCRIBED')
    const memberPublic = await subscribeRoom(member, room.room_id, { private: false, topic: `pub-${uuid()}` })
    expect(memberPublic.status).toBe('SUBSCRIBED')
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    for (let s = 0; s < 5; s++) await draw(host, room.room_id, s)
    const vEnd = await roomVersion(room.room_id)
    expect(await waitFor(() => maxVersion(memberPublic) >= vEnd, 10000)).toBe(true) // control
    await sleep(1000)
    expect(outsiderPublic.events).toEqual([])
    expect(priv.events).toEqual([])
  })

  it('a removed player stops receiving room events', async () => {
    const host = await signIn()
    const room = await createRoom(host, longGame())
    const [p1, p2] = await joinAll(room.code, users.slice(0, 2))
    const s1 = await subscribeRoom(p1, room.room_id, { private: false, topic: `pub-${uuid()}` })
    const s2 = await subscribeRoom(p2, room.room_id, { private: false, topic: `pub-${uuid()}` })
    await rpc(host, 'update_room_config', { p_room_id: room.room_id, p_config: longGame() })
    const vBefore = await roomVersion(room.room_id)
    expect(await waitFor(() => maxVersion(s1) >= vBefore && maxVersion(s2) >= vBefore, 10000)).toBe(true)
    await rpc(host, 'remove_player', { p_room_id: room.room_id, p_player_id: p1.playerId })
    for (let i = 0; i < 3; i++) await rpc(host, 'update_room_config', { p_room_id: room.room_id, p_config: longGame() })
    const vEnd = await roomVersion(room.room_id)
    expect(await waitFor(() => maxVersion(s2) >= vEnd, 10000)).toBe(true) // control
    await sleep(500)
    expect(s1.events.filter((e) => e.version > vBefore)).toEqual([])
  })

  it('presence works for members on the private channel', async () => {
    const host = await signIn()
    const room = await createRoom(host, longGame())
    const [a, b] = await joinAll(room.code, users.slice(0, 2))
    const sh = await subscribeRoom(host, room.room_id, { presence: true })
    const sa = await subscribeRoom(a, room.room_id, { presence: true })
    const sb = await subscribeRoom(b, room.room_id, { presence: true })
    expect([sh.status, sa.status, sb.status]).toEqual(['SUBSCRIBED', 'SUBSCRIBED', 'SUBSCRIBED'])
    expect(await sa.channel.track({ name: 'Ana' })).toBe('ok')
    expect(await sb.channel.track({ name: 'Beto' })).toBe('ok')
    const seen = await waitFor(() => {
      const st = sh.channel.presenceState()
      return Boolean(st[a.uid] && st[b.uid])
    }, 8000)
    expect(seen).toBe(true)
    // leaving is reflected
    await sb.channel.untrack()
    expect(await waitFor(() => !sh.channel.presenceState()[b.uid], 8000)).toBe(true)
  })
})

describe('realtime: spoofing', () => {
  it('outsider on the public variant of the topic cannot inject presence or broadcasts; members cannot broadcast', async () => {
    const host = await signIn()
    const room = await createRoom(host, longGame())
    const [a, b] = await joinAll(room.code, users.slice(0, 2))
    const outsider = await signIn()
    const sa = await subscribeRoom(a, room.room_id, { presence: true })
    const received: unknown[] = []
    sa.channel.on('broadcast', { event: '*' }, (m) => received.push(m))
    const sb = await subscribeRoom(b, room.room_id, { presence: true })
    // same topic name, but as a public channel (no authorization needed to join)
    const so = await subscribeRoom(outsider, room.room_id, { private: false, presence: true })
    expect([sa.status, sb.status, so.status]).toEqual(['SUBSCRIBED', 'SUBSCRIBED', 'SUBSCRIBED'])
    await so.channel.track({ name: 'Intruso' })
    await so.channel.send({ type: 'broadcast', event: 'ring', payload: { version: 999999 } })
    await sb.channel.send({ type: 'broadcast', event: 'ring', payload: { version: 999999 } }) // INSERT policy: presence only
    expect(await sb.channel.track({ name: 'Beto' })).toBe('ok')
    expect(await waitFor(() => Boolean(sa.channel.presenceState()[b.uid]), 8000)).toBe(true)
    await sleep(1500)
    expect(Object.keys(sa.channel.presenceState())).not.toContain(outsider.uid)
    expect(received).toEqual([])
    // and the public variant never sees the members' presence
    expect(Object.keys(so.channel.presenceState())).not.toContain(b.uid)
  })
})

describe('realtime: reconnection and refresh', () => {
  it('channel removed (disconnect), 5 draws, re-subscribe + refetch → state equals the host’s; new events arrive', async () => {
    const host = await signIn()
    const room = await createRoom(host, longGame())
    const [p] = await joinAll(room.code, users.slice(0, 1))
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    let seq = (await draw(host, room.room_id, 0)).seq
    const sub = await subscribeRoom(p, room.room_id)
    expect(sub.status).toBe('SUBSCRIBED')
    seq = (await draw(host, room.room_id, seq)).seq
    expect(await waitFor(() => maxVersion(sub) >= 0 && sub.events.some((e) => e.last_draw_seq === seq), 10000)).toBe(true)
    await p.client.removeChannel(sub.channel)
    const local: RoomSnapshot = await state(p, room.room_id) // what the client had when it went offline
    for (let i = 0; i < 5; i++) seq = (await draw(host, room.room_id, seq)).seq
    await sleep(500)
    const countWhileOff = sub.events.length
    const sub2 = await subscribeRoom(p, room.room_id)
    expect(sub2.status).toBe('SUBSCRIBED')
    // on SUBSCRIBED after a disconnect the client refetches the snapshot
    const refetched = await state(p, room.room_id)
    const hostSnap = await state(host, room.room_id)
    expect(refetched.version).toBe(hostSnap.version)
    expect(refetched.version).toBeGreaterThan(local.version)
    expect(refetched.draws).toEqual(hostSnap.draws)
    expect(refetched.draws).toHaveLength(7)
    expect(sub.events.length).toBe(countWhileOff) // removed channel received nothing
    seq = (await draw(host, room.room_id, seq)).seq
    const vEnd = await roomVersion(room.room_id)
    expect(await waitFor(() => maxVersion(sub2) >= vEnd, 10000)).toBe(true)
  })

  it('socket dropped in the middle of a draw sequence and reconnected while the host keeps drawing → converges', async () => {
    const host = await signIn()
    const room = await createRoom(host, longGame())
    const [p] = await joinAll(room.code, users.slice(0, 1))
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    let sub = await subscribeRoom(p, room.room_id)
    let current = await state(p, room.room_id)
    let reconnected = false
    const drawing = (async () => {
      let seq = 0
      for (let i = 0; i < 30; i++) {
        seq = (await draw(host, room.room_id, seq)).seq
        await sleep(30)
      }
    })()
    await waitFor(() => sub.events.some((e) => e.last_draw_seq >= 5), 10000)
    p.client.realtime.disconnect() // network drop
    await sleep(400)
    // reconnect while draws continue
    await p.client.removeAllChannels()
    await p.client.realtime.setAuth(p.session.access_token)
    sub = await subscribeRoom(p, room.room_id)
    reconnected = sub.status === 'SUBSCRIBED'
    const afterReconnect = await state(p, room.room_id)
    if (afterReconnect.version >= current.version) current = afterReconnect
    await drawing
    const vEnd = await roomVersion(room.room_id)
    // doorbell → refetch with version guard
    expect(await waitFor(() => maxVersion(sub) >= vEnd, 10000)).toBe(true)
    const fresh = await state(p, room.room_id)
    if (fresh.version >= current.version) current = fresh
    const hostSnap = await state(host, room.room_id)
    expect(reconnected).toBe(true)
    expect(current.version).toBe(hostSnap.version)
    expect(current.draws).toEqual(hostSnap.draws)
    expect(current.draws).toHaveLength(30)
    const l = loss(sub, afterReconnect.version + 1, vEnd)
    console.info(`[metrics] after mid-game reconnect: ${l.received}/${l.expected} events, ${l.outOfOrder} out of order`)
  })

  it('page refresh: a new client restoring the same session keeps the same player, cards and state', async () => {
    const host = await signIn()
    const room = await createRoom(host, config({ cards_per_player: 3, stages: [stage({ pattern_key: 'full', winners_quota: 50 })] }))
    const a = await signIn()
    const joined = await rpc<{ player_id: string }>(a, 'join_room', { p_code: room.code, p_name: 'Ana' })
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    for (let s = 0; s < 4; s++) await draw(host, room.room_id, s)
    const before = await state(a, room.room_id)
    // "refresh": the old tab is gone, a new client restores the persisted session
    await a.client.removeAllChannels()
    a.client.realtime.disconnect()
    const b = await restoreSession(a.session)
    expect(b.uid).toBe(a.uid)
    const again = await rpc<{ player_id: string }>(b, 'join_room', { p_code: room.code, p_name: 'Ana de novo' })
    expect(again.player_id).toBe(joined.player_id)
    const after = await state(b, room.room_id)
    expect(after.me.player_id).toBe(joined.player_id)
    expect(after.my_cards).toEqual(before.my_cards)
    expect(after.my_cards).toHaveLength(3)
    expect(after.draws).toEqual(before.draws)
    expect(after.version).toBe(before.version) // re-entry does not bump the version
    expect(after.players.find((p) => p.id === joined.player_id)?.name).toBe('Ana') // name unchanged
    const sub = await subscribeRoom(b, room.room_id)
    expect(sub.status).toBe('SUBSCRIBED')
    await draw(host, room.room_id, 4)
    const vEnd = await roomVersion(room.room_id)
    expect(await waitFor(() => maxVersion(sub) >= vEnd, 10000)).toBe(true)
    const mine = await rpc<{ room_id: string; role: string }[]>(b, 'my_rooms')
    expect(mine.find((m) => m.room_id === room.room_id)?.role).toBe('player')
  })
})

describe('realtime: version guard soundness', () => {
  it('version increases by exactly 1 per successful mutation and never for reads, replays, no-ops or failures', async () => {
    const host = await signIn()
    const room = await createRoom(
      host,
      config({
        auto_pause_on_win: true,
        stages: [stage({ pattern_key: 'line_any', winners_quota: 1, tie_rule: 'random' }), stage({ pattern_key: 'full', winners_quota: 50 })],
      }),
    )
    const sub = await subscribeRoom(host, room.room_id)
    const rid = room.room_id
    let v = await roomVersion(rid)
    const expectBump = async (label: string, fn: () => Promise<unknown>, bump: 0 | 1) => {
      await fn().catch(() => {})
      const now = await roomVersion(rid)
      expect(now - v, label).toBe(bump)
      v = now
    }
    const [p1, p2, p3] = users.slice(0, 3)
    const tv = await signIn()
    const cohost = await signIn()
    await expectBump('join p1', () => rpc(p1, 'join_room', { p_code: room.code, p_name: 'A' }), 1)
    await expectBump('rejoin p1 (idempotent)', () => rpc(p1, 'join_room', { p_code: room.code, p_name: 'A' }), 0)
    await expectBump('join p2', () => rpc(p2, 'join_room', { p_code: room.code, p_name: 'B' }), 1)
    await expectBump('join p3', () => rpc(p3, 'join_room', { p_code: room.code, p_name: 'C' }), 1)
    await expectBump('viewer joins', () => rpc(tv, 'join_as_viewer', { p_code: room.code, p_viewer_key: room.viewer_key }), 1)
    await expectBump('viewer joins again', () => rpc(tv, 'join_as_viewer', { p_code: room.code, p_viewer_key: room.viewer_key }), 0)
    await expectBump('claim host', () => rpc(cohost, 'claim_host', { p_code: room.code, p_host_key: room.host_key }), 1)
    await expectBump('claim host again', () => rpc(cohost, 'claim_host', { p_code: room.code, p_host_key: room.host_key }), 0)
    await expectBump('rotate viewer key', () => rpc(host, 'rotate_viewer_key', { p_room_id: rid }), 0)
    await expectBump('read state', () => state(p1, rid), 0)
    await expectBump('failed draw in lobby', () => draw(host, rid, 0), 0)
    await expectBump('config', () => rpc(host, 'update_room_config', { p_room_id: rid, p_config: config({ auto_pause_on_win: true, stages: [stage({ pattern_key: 'line_any', winners_quota: 1, tie_rule: 'random' }), stage({ pattern_key: 'full', winners_quota: 50 })] }) }), 1)
    await expectBump('start', () => rpc(host, 'start_game', { p_room_id: rid }), 1)
    const reqs: string[] = []
    let seq = 0
    let status = 'running'
    while (status === 'running') {
      const r = uuid()
      reqs.push(r)
      let res: { seq: number; room_status: string } | undefined
      await expectBump(`draw ${seq + 1}`, async () => {
        res = await draw(host, rid, seq, r)
      }, 1)
      seq = res!.seq
      status = res!.room_status
    }
    expect(status).toBe('paused') // stage 1 won → auto-pause in the same transaction (still +1)
    await expectBump('replay', () => draw(host, rid, 0, reqs[0]), 0)
    await expectBump('stale draw while paused', () => draw(host, rid, seq), 0)
    await expectBump('resume (activates stage 2)', () => rpc(host, 'resume_game', { p_room_id: rid }), 1)
    await expectBump('pause', () => rpc(host, 'pause_game', { p_room_id: rid }), 1)
    await expectBump('pause again (invalid_state)', () => rpc(host, 'pause_game', { p_room_id: rid }), 0)
    await expectBump('resume', () => rpc(host, 'resume_game', { p_room_id: rid }), 1)
    await expectBump('not_host draw', () => draw(p1, rid, seq), 0)
    await expectBump('finish', () => rpc(host, 'finish_game', { p_room_id: rid }), 1)
    await expectBump('finish again', () => rpc(host, 'finish_game', { p_room_id: rid }), 0)
    expect(await errCode(host, 'resume_game', { p_room_id: rid })).toBe('room_finished')

    // Realtime: within one RPC several UPDATEs can carry the SAME version (draw + auto-pause),
    // but a later RPC always carries a higher one. The last event of each version is the committed state.
    expect(await waitFor(() => maxVersion(sub) >= v, 10000)).toBe(true)
    const byVersion = new Map<number, string[]>()
    for (const e of sub.events) byVersion.set(e.version, [...(byVersion.get(e.version) ?? []), e.status])
    const multi = [...byVersion.entries()].filter(([, s]) => s.length > 1)
    console.info(`[metrics] versions with >1 realtime event: ${JSON.stringify(multi)}`)
    let ooo = 0
    for (let i = 1; i < sub.events.length; i++) if (sub.events[i].version < sub.events[i - 1].version) ooo++
    expect(ooo).toBe(0)
    // the snapshot of the final version matches the last event's row
    const final = await state(host, rid)
    const lastEvt = sub.events[sub.events.length - 1]
    expect(lastEvt.version).toBe(final.version)
    expect(lastEvt.status).toBe(final.room.status)
    const auditCount = await q<{ n: number }>(`select count(*)::int n from public.audit_log where room_id = $1 and action = 'draw'`, [rid])
    expect(auditCount[0].n).toBe(seq)
  })
})
