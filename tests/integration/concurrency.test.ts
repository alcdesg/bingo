/**
 * Concurrency and idempotency: simultaneous draws, duplicate requests, host on
 * two devices, pause vs draw, joins vs start, remove vs join, unprivileged
 * draws, and 5 rooms playing in parallel.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { DrawResult } from '../../src/types/contracts'
import {
  RpcError,
  assertStackUp,
  cleanupClients,
  closeDb,
  config,
  createRoom,
  draw,
  errCode,
  joinAll,
  playGame,
  q,
  roomVersion,
  rpc,
  signIn,
  signInMany,
  sleep,
  simulateRoom,
  simulationMismatches,
  sqlInvalidWinners,
  stage,
  state,
  uuid,
  type User,
} from './helpers'

let users: User[] = []

beforeAll(async () => {
  await assertStackUp()
  users = await signInMany(30)
})

afterAll(async () => {
  await cleanupClients()
  await closeDb()
})

type Outcome = { ok: true; data: DrawResult } | { ok: false; code: string }
async function attempt(p: Promise<DrawResult>): Promise<Outcome> {
  try {
    return { ok: true, data: await p }
  } catch (e) {
    if (e instanceof RpcError) return { ok: false, code: e.code }
    throw e
  }
}

async function runningRoom(host: User, nPlayers = 3, cfg = config({ stages: [stage({ pattern_key: 'full', winners_quota: 50 })] })) {
  const room = await createRoom(host, cfg)
  const players = await joinAll(room.code, users.slice(0, nPlayers))
  await rpc(host, 'start_game', { p_room_id: room.room_id })
  return { room, players }
}

describe('concurrency: draw_next', () => {
  it('10 concurrent draws with the same expected_seq and different request ids → exactly 1 success, 9 stale_seq', async () => {
    const host = await signIn()
    const { room } = await runningRoom(host)
    for (const expected of [0, 1, 2]) {
      const v0 = await roomVersion(room.room_id)
      const out = await Promise.all(Array.from({ length: 10 }, () => attempt(draw(host, room.room_id, expected))))
      const ok = out.filter((o) => o.ok)
      expect(ok).toHaveLength(1)
      expect(out.filter((o) => !o.ok).map((o) => (o as { code: string }).code)).toEqual(Array(9).fill('stale_seq'))
      expect(await roomVersion(room.room_id)).toBe(v0 + 1)
    }
    const rows = await q<{ seq: number }>('select seq from public.draws where room_id = $1 order by seq', [room.room_id])
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3])
  })

  it('10 concurrent draws with the SAME request id → all return the same number, 1 row, 1 non-replay', async () => {
    const host = await signIn()
    const { room } = await runningRoom(host)
    const rid = uuid()
    const v0 = await roomVersion(room.room_id)
    const out = await Promise.all(Array.from({ length: 10 }, () => draw(host, room.room_id, 0, rid)))
    expect(new Set(out.map((o) => o.number)).size).toBe(1)
    expect(new Set(out.map((o) => o.seq))).toEqual(new Set([1]))
    expect(new Set(out.map((o) => o.drawn_at)).size).toBe(1)
    expect(out.filter((o) => !o.replay)).toHaveLength(1)
    expect(out.filter((o) => o.replay)).toHaveLength(9)
    expect((await q('select 1 from public.draws where room_id = $1', [room.room_id])).length).toBe(1)
    expect(await roomVersion(room.room_id)).toBe(v0 + 1) // replays do not bump the version
  })

  it('duplicate request after a state change (pause, later draws, finish) still returns the original draw as replay', async () => {
    const host = await signIn()
    const { room } = await runningRoom(host)
    const rid = uuid()
    const first = await draw(host, room.room_id, 0, rid)
    expect(first.replay).toBe(false)
    await rpc(host, 'pause_game', { p_room_id: room.room_id })
    const v = await roomVersion(room.room_id)
    const r1 = await draw(host, room.room_id, 0, rid)
    expect(r1).toMatchObject({ seq: 1, number: first.number, replay: true, room_status: 'paused', new_winners: first.new_winners })
    expect(await roomVersion(room.room_id)).toBe(v)
    await rpc(host, 'resume_game', { p_room_id: room.room_id })
    await draw(host, room.room_id, 1)
    await draw(host, room.room_id, 2)
    // stale expected_seq is ignored for a replay (the request already happened)
    const r2 = await draw(host, room.room_id, 0, rid)
    expect(r2).toMatchObject({ seq: 1, number: first.number, replay: true })
    await rpc(host, 'finish_game', { p_room_id: room.room_id })
    const r3 = await draw(host, room.room_id, 99, rid)
    expect(r3).toMatchObject({ seq: 1, number: first.number, replay: true, room_status: 'finished' })
    // a new request id after finish is refused
    expect(await errCode(host, 'draw_next', { p_room_id: room.room_id, p_request_id: uuid(), p_expected_seq: 3 })).toBe('room_finished')
    // null request id / expected seq
    const other = await runningRoom(await signIn())
    expect(await errCode(other.room.host, 'draw_next', { p_room_id: other.room.room_id, p_request_id: null, p_expected_seq: 0 })).toBe(
      'invalid_state',
    )
    expect(await errCode(other.room.host, 'draw_next', { p_room_id: other.room.room_id, p_request_id: uuid(), p_expected_seq: null })).toBe(
      'stale_seq',
    )
    expect(await errCode(other.room.host, 'draw_next', { p_room_id: other.room.room_id, p_request_id: uuid(), p_expected_seq: 5 })).toBe(
      'stale_seq',
    )
  })

  it('the same request id in another room is an independent draw (idempotency is per room)', async () => {
    const host = await signIn()
    const a = await runningRoom(host)
    const b = await runningRoom(host)
    const rid = uuid()
    const da = await draw(host, a.room.room_id, 0, rid)
    const db = await draw(host, b.room.room_id, 0, rid)
    expect(da.replay).toBe(false)
    expect(db.replay).toBe(false)
  })

  it('host on two devices (claim_host) drawing simultaneously: never two numbers for one seq; full game stays consistent', async () => {
    const hostA = await signIn()
    const cfg = config({
      auto_pause_on_win: false,
      stages: [
        stage({ pattern_key: 'line_h', winners_quota: 1, tie_rule: 'random' }),
        stage({ pattern_key: 'line_v', winners_quota: 2, tie_rule: 'random' }),
        stage({ pattern_key: 'full', winners_quota: 50, allow_repeat_winner: true, tie_rule: 'all' }),
      ],
    })
    const room = await createRoom(hostA, cfg)
    const hostB = await signIn()
    expect(await errCode(hostB, 'draw_next', { p_room_id: room.room_id, p_request_id: uuid(), p_expected_seq: 0 })).toBe('not_host')
    await rpc(hostB, 'claim_host', { p_code: room.code, p_host_key: room.host_key })
    const players = await joinAll(room.code, users.slice(0, 20))
    await rpc(hostA, 'start_game', { p_room_id: room.room_id })
    expect((await state(hostB, room.room_id)).me.role).toBe('host')

    let seq = 0
    let rounds = 0
    let doubleWins = 0
    while (seq < 75) {
      rounds++
      const [a, b] = await Promise.all([attempt(draw(hostA, room.room_id, seq)), attempt(draw(hostB, room.room_id, seq))])
      const oks = [a, b].filter((o) => o.ok) as { ok: true; data: DrawResult }[]
      if (oks.length !== 1) doubleWins++
      const fails = [a, b].filter((o) => !o.ok) as { ok: false; code: string }[]
      // The loser gets stale_seq; on the 75th draw the room auto-finishes, so it may get room_finished.
      expect(fails.every((f) => f.code === 'stale_seq' || (f.code === 'room_finished' && oks[0].data.seq === 75))).toBe(true)
      seq = oks[0].data.seq
    }
    expect(doubleWins).toBe(0)
    expect(rounds).toBe(75)
    const rows = await q<{ seq: number; number: number }>('select seq, number from public.draws where room_id = $1 order by seq', [
      room.room_id,
    ])
    expect(rows.map((r) => r.seq)).toEqual(Array.from({ length: 75 }, (_, i) => i + 1))
    expect(new Set(rows.map((r) => r.number)).size).toBe(75)
    // Concurrent evaluation with ties: rules still hold exactly
    expect(await sqlInvalidWinners(room.room_id)).toEqual([])
    expect(await simulationMismatches(room.room_id, await simulateRoom(room.room_id))).toEqual([])
    const s = await state(players[0], room.room_id)
    expect(s.winners.filter((w) => w.stage_id === s.stages[0].id)).toHaveLength(1)
    expect(s.winners.filter((w) => w.stage_id === s.stages[1].id)).toHaveLength(2)
  }, 120_000)

  it('two hosts resuming at the same time: one resume, stage activated once', async () => {
    const hostA = await signIn()
    const room = await createRoom(
      hostA,
      config({
        auto_pause_on_win: true,
        stages: [
          stage({ pattern_key: 'line_any', winners_quota: 1, tie_rule: 'random' }),
          stage({ pattern_key: 'full', winners_quota: 50, allow_repeat_winner: true }),
        ],
      }),
    )
    const hostB = await signIn()
    await rpc(hostB, 'claim_host', { p_code: room.code, p_host_key: room.host_key })
    await joinAll(room.code, users.slice(0, 10))
    await rpc(hostA, 'start_game', { p_room_id: room.room_id })
    let seq = 0
    let st = 'running'
    while (st === 'running') {
      const d = await draw(hostA, room.room_id, seq)
      seq = d.seq
      st = d.room_status
    }
    expect(st).toBe('paused')
    const res = await Promise.all(
      [hostA, hostB, hostA, hostB].map((h) =>
        rpc(h, 'resume_game', { p_room_id: room.room_id }).then(
          () => 'OK',
          (e: RpcError) => e.code,
        ),
      ),
    )
    expect(res.filter((r) => r === 'OK')).toHaveLength(1)
    expect(res.filter((r) => r !== 'OK').every((r) => r === 'invalid_state')).toBe(true)
    const acts = await q<{ n: number }>(
      `select count(*)::int n from public.audit_log where room_id = $1 and action = 'stage_activated'`,
      [room.room_id],
    )
    expect(acts[0].n).toBe(1)
  })

  it('concurrent pause + draw: either the draw lands before the pause or is refused; state stays consistent (20 rounds)', async () => {
    const host = await signIn()
    const { room } = await runningRoom(host)
    const tally = { drawThenPause: 0, pauseThenRefused: 0 }
    let seq = 0
    for (let i = 0; i < 20; i++) {
      // alternate which request is sent first so both interleavings happen
      const doDraw = () => attempt(draw(host, room.room_id, seq))
      const doPause = () =>
        rpc(host, 'pause_game', { p_room_id: room.room_id }).then(
          () => 'OK',
          (e: RpcError) => e.code,
        )
      let d: Outcome
      let p: string
      if (i % 2 === 0) [d, p] = await Promise.all([doDraw(), doPause()])
      else [p, d] = await Promise.all([doPause(), doDraw()])
      expect(p).toBe('OK') // the pause always succeeds (the draw never finishes/pauses this room)
      if (d.ok) {
        tally.drawThenPause++
        seq = d.data.seq
      } else {
        expect(d.code).toBe('invalid_state')
        tally.pauseThenRefused++
      }
      const s = await state(host, room.room_id)
      expect(s.room.status).toBe('paused')
      expect(s.room.last_draw_seq).toBe(seq)
      expect(s.draws).toHaveLength(seq)
      await rpc(host, 'resume_game', { p_room_id: room.room_id })
    }
    console.info(`[metrics] pause+draw races: ${JSON.stringify(tally)}`)
    expect(tally.drawThenPause + tally.pauseThenRefused).toBe(20)
  })
})

describe('concurrency: membership', () => {
  it('concurrent joins while the host starts the game: no half-created player (each has exactly cards_per_player cards)', async () => {
    // start_game is fired after a varying delay so it lands in the middle of the joins
    for (const delay of [5, 15, 30, 45]) {
      const host = await signIn()
      const room = await createRoom(host, config({ cards_per_player: 2 }))
      const joiners = users.slice(0, 30)
      const joins = joiners.map((u, i) =>
        rpc(u, 'join_room', { p_code: room.code, p_name: `J${i}` }).then(
          () => 'OK',
          (e: RpcError) => e.code,
        ),
      )
      await sleep(delay)
      const start = rpc(host, 'start_game', { p_room_id: room.room_id }).then(() => 'STARTED')
      const results = await Promise.all([...joins, start])
      const joinResults = results.filter((r) => r !== 'STARTED')
      expect(joinResults.every((r) => r === 'OK' || r === 'room_locked')).toBe(true)
      const okCount = joinResults.filter((r) => r === 'OK').length
      console.info(`[metrics] join/start race (start after ${delay} ms): ${okCount} joined, ${joinResults.length - okCount} room_locked`)
      const rows = await q<{ id: string; n: number }>(
        `select p.id, (select count(*)::int from public.cards c where c.player_id = p.id) n
           from public.players p where p.room_id = $1`,
        [room.room_id],
      )
      expect(rows).toHaveLength(okCount)
      expect(rows.every((r) => r.n === 2)).toBe(true)
      const late = await q<{ n: number }>(
        `select count(*)::int n from public.audit_log where room_id = $1 and action = 'player_joined' and (details->>'late')::boolean`,
        [room.room_id],
      )
      expect(late[0].n).toBe(0)
      const started = await q<{ details: { players: number; cards: number } }>(
        `select details from public.audit_log where room_id = $1 and action = 'game_started'`,
        [room.room_id],
      )
      expect(started[0].details).toMatchObject({ players: okCount, cards: okCount * 2 })
    }
  })

  it('concurrent remove_player + joins + rejoin attempts: removed players have no cards and cannot come back', async () => {
    const host = await signIn()
    const room = await createRoom(host, config({ cards_per_player: 2 }))
    const first = await joinAll(room.code, users.slice(0, 10))
    const victims = first.slice(0, 5)
    const res = await Promise.all([
      ...victims.map((v) => rpc(host, 'remove_player', { p_room_id: room.room_id, p_player_id: v.playerId })),
      ...users.slice(10, 20).map((u, i) => rpc(u, 'join_room', { p_code: room.code, p_name: `Novo ${i}` })),
      ...victims.map((v) =>
        rpc<{ player_id: string }>(v, 'join_room', { p_code: room.code, p_name: 'De volta' }).then(
          (r) => (r.player_id === v.playerId ? 'SAME' : 'NEW'),
          (e: RpcError) => e.code,
        ),
      ),
    ])
    const rejoin = res.slice(15) as string[]
    // before its removal the re-entry is idempotent (same player); after it → player_removed. Never a new player.
    expect(rejoin.every((r) => r === 'SAME' || r === 'player_removed')).toBe(true)
    const rows = await q<{ id: string; status: string; n: number }>(
      `select p.id, p.status, (select count(*)::int from public.cards c where c.player_id = p.id) n
         from public.players p where p.room_id = $1`,
      [room.room_id],
    )
    expect(rows).toHaveLength(20)
    const removed = rows.filter((r) => r.status === 'removed')
    expect(new Set(removed.map((r) => r.id))).toEqual(new Set(victims.map((v) => v.playerId)))
    expect(removed.every((r) => r.n === 0)).toBe(true)
    expect(rows.filter((r) => r.status === 'active').every((r) => r.n === 2)).toBe(true)
    // afterwards: rejoin refused, snapshot refused
    for (const v of victims) {
      expect(await errCode(v, 'join_room', { p_code: room.code, p_name: 'De novo' })).toBe('player_removed')
      expect(await errCode(v, 'get_room_state', { p_room_id: room.room_id })).toBe('player_removed')
    }
    // removing twice is a no-op, removing from another room → player_not_found
    const v0 = await roomVersion(room.room_id)
    await rpc(host, 'remove_player', { p_room_id: room.room_id, p_player_id: victims[0].playerId })
    expect(await roomVersion(room.room_id)).toBe(v0)
    const other = await createRoom(host, config())
    expect(await errCode(host, 'remove_player', { p_room_id: other.room_id, p_player_id: victims[1].playerId })).toBe('player_not_found')
    expect(await errCode(host, 'remove_player', { p_room_id: room.room_id, p_player_id: uuid() })).toBe('player_not_found')
    // remove only in lobby
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    const active = rows.find((r) => r.status === 'active')!
    expect(await errCode(host, 'remove_player', { p_room_id: room.room_id, p_player_id: active.id })).toBe('invalid_state')
  })
})

describe('concurrency: privileges', () => {
  it('draw_next / pause / resume / start / finish / remove / config by player, viewer or outsider → not_host', async () => {
    const host = await signIn()
    const room = await createRoom(host, config())
    const [player] = await joinAll(room.code, users.slice(0, 1))
    const viewer = await signIn()
    await rpc(viewer, 'join_as_viewer', { p_code: room.code, p_viewer_key: room.viewer_key })
    const outsider = await signIn()
    const rid = room.room_id
    for (const who of [player, viewer, outsider]) {
      expect(await errCode(who, 'start_game', { p_room_id: rid })).toBe('not_host')
      expect(await errCode(who, 'update_room_config', { p_room_id: rid, p_config: config() })).toBe('not_host')
      expect(await errCode(who, 'remove_player', { p_room_id: rid, p_player_id: player.playerId })).toBe('not_host')
      expect(await errCode(who, 'rotate_viewer_key', { p_room_id: rid })).toBe('not_host')
    }
    await rpc(host, 'start_game', { p_room_id: rid })
    const hostRequest = uuid()
    const hostDraw = await draw(host, rid, 0, hostRequest)
    for (const who of [player, viewer, outsider]) {
      expect(await errCode(who, 'draw_next', { p_room_id: rid, p_request_id: uuid(), p_expected_seq: 1 })).toBe('not_host')
      // cannot even replay the host's request id
      expect(await errCode(who, 'draw_next', { p_room_id: rid, p_request_id: hostRequest, p_expected_seq: 0 })).toBe('not_host')
      expect(await errCode(who, 'pause_game', { p_room_id: rid })).toBe('not_host')
      expect(await errCode(who, 'finish_game', { p_room_id: rid })).toBe('not_host')
    }
    await rpc(host, 'pause_game', { p_room_id: rid })
    for (const who of [player, viewer, outsider]) expect(await errCode(who, 'resume_game', { p_room_id: rid })).toBe('not_host')
    const s = await state(host, rid)
    expect(s.draws).toHaveLength(1)
    expect(s.draws[0].number).toBe(hostDraw.number)
    expect(await errCode(host, 'draw_next', { p_room_id: uuid(), p_request_id: uuid(), p_expected_seq: 0 })).toBe('room_not_found')
  })
})

describe('concurrency: isolation', () => {
  it('5 rooms play complete games in parallel: independent draws, no cross-room winners', async () => {
    const hosts = await signInMany(5)
    const players = users.slice(0, 12)
    const cfg = config({
      cards_per_player: 2,
      auto_pause_on_win: true,
      stages: [
        stage({ pattern_key: 'line_h', winners_quota: 2, tie_rule: 'random' }),
        stage({ pattern_key: 'letter_x', winners_quota: 1, tie_rule: 'all' }),
        stage({ pattern_key: 'full', winners_quota: 50, allow_repeat_winner: true }),
      ],
    })
    const rooms = await Promise.all(hosts.map((h, i) => createRoom(h, cfg, `Sala paralela ${i + 1}`)))
    // the same 12 users join all 5 rooms concurrently
    await Promise.all(rooms.map((r) => joinAll(r.code, players)))
    await Promise.all(rooms.map((r) => rpc(r.host, 'start_game', { p_room_id: r.room_id })))
    const t0 = Date.now()
    const games = await Promise.all(rooms.map((r) => playGame(r.host, r.room_id)))
    console.info(`[metrics] 5 parallel rooms, complete games (${games.map((g) => g.length).join('/')} draws): ${Date.now() - t0} ms`)

    const seqs: string[] = []
    for (const r of rooms) {
      const d = await q<{ seq: number; number: number }>('select seq, number from public.draws where room_id = $1 order by seq', [r.room_id])
      // Since 20261225000100 the last stage (full, quota 50 > 12 players) is
      // completed as soon as all 12 players won it, so a game may end before
      // ball 75; it must end exactly at the draw that completed the last stage.
      const n = d.length
      expect(n).toBeGreaterThanOrEqual(24)
      expect(n).toBeLessThanOrEqual(75)
      expect(d.map((x) => x.seq)).toEqual(Array.from({ length: n }, (_, i) => i + 1))
      expect(new Set(d.map((x) => x.number)).size).toBe(n)
      const fin = await q<{ status: string; reason: string; seq: number }>(
        `select r.status, a.details ->> 'reason' reason, (a.details ->> 'draw_seq')::int seq
           from public.rooms r join public.audit_log a on a.room_id = r.id and a.action = 'game_finished'
          where r.id = $1`,
        [r.room_id],
      )
      expect(fin).toHaveLength(1)
      expect(fin[0]).toMatchObject({ status: 'finished', seq: n })
      if (n < 75) expect(fin[0].reason).toBe('all_stages_completed')
      seqs.push(d.map((x) => x.number).join(','))
      expect(await sqlInvalidWinners(r.room_id)).toEqual([])
      expect(await simulationMismatches(r.room_id, await simulateRoom(r.room_id))).toEqual([])
      const cards = await q<{ n: number }>('select count(*)::int n from public.cards where room_id = $1', [r.room_id])
      expect(cards[0].n).toBe(24)
    }
    expect(new Set(seqs).size).toBe(5) // independent random sequences
    const cross = await q(
      `select w.id from public.winners w
         join public.cards c on c.id = w.card_id
         join public.players p on p.id = w.player_id
         join public.stages s on s.id = w.stage_id
        where w.room_id = any($1::uuid[]) and (c.room_id <> w.room_id or p.room_id <> w.room_id or s.room_id <> w.room_id)`,
      [rooms.map((r) => r.room_id)],
    )
    expect(cross).toEqual([])
    // a player of all five rooms sees each room's own draws
    const snaps = await Promise.all(rooms.map((r) => state(players[0], r.room_id)))
    snaps.forEach((s, i) => expect(s.draws.map((d) => d.number).join(',')).toBe(seqs[i]))
  }, 180_000)
})
