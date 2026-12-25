/**
 * Fase C (25/12) — Agente 05 (QA). Manual marking (rooms.manual_marking,
 * cards.marked_mask, public.mark_cell) from migration 20261225000100.
 *
 * C. permissions, states, inputs, "only marked cells count", winning mark,
 *    versions/doorbell, persistence, privacy, concurrency (same ball, pause,
 *    double tap, host drawing while players mark), automatic-room regression.
 * D. performance sanity: 30 players marking once per ball for a whole game.
 *
 * All game actions are RPCs by real anonymous users; SQL is used only to read.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { markedMask, matches, PATTERNS } from '../../src/engine'
import { PRESETS } from '../../src/lib/config'
import type { DrawResult, MarkCellResult, SnapshotCard } from '../../src/types/contracts'
import {
  assertStackUp,
  cleanupClients,
  closeDb,
  config,
  createRoom,
  dbCards,
  dbDraws,
  draw,
  errCode,
  joinAll,
  markCell,
  newClient,
  percentile,
  playGame,
  q,
  restoreSession,
  roomVersion,
  rpc,
  rpcError,
  signIn,
  signInMany,
  sleep,
  sqlInvalidWinners,
  stage,
  stageTimelineProblems,
  state,
  subscribeRoom,
  waitFor,
  warmUp,
  type Player,
  type Room,
  type User,
  uuid,
} from './helpers'

let users: User[] = []

beforeAll(async () => {
  await assertStackUp()
  users = await signInMany(34)
})

afterAll(async () => {
  await cleanupClients()
  await closeDb()
})

const CORNERS = [0, 4, 20, 24]
const manual = (o: Parameters<typeof config>[0] = {}) => config({ manual_marking: true, ...o })

/** Draws until `pred(drawnNumbers)` holds (or the room stops running / 75 balls). Returns the last seq. */
async function drawUntil(host: User, roomId: string, pred: (drawn: Set<number>) => boolean): Promise<number> {
  let seq = (await state(host, roomId)).room.last_draw_seq
  let drawn = new Set(await dbDraws(roomId))
  while (!pred(drawn) && seq < 75) {
    const d = await draw(host, roomId, seq)
    seq = d.seq
    drawn = new Set(await dbDraws(roomId))
    if (d.room_status !== 'running') break
  }
  return seq
}

const winnersOf = (roomId: string) =>
  q<{ id: string; stage_id: string; player_id: string; card_id: string; draw_seq: number; tie_size: number; selection: string; position: number }>(
    `select w.id, w.stage_id, w.player_id, w.card_id, w.draw_seq, w.tie_size, w.selection, s.position
       from public.winners w join public.stages s on s.id = w.stage_id where w.room_id = $1 order by w.created_at, w.id`,
    [roomId],
  )
const maskOf = async (cardId: string) => (await q<{ m: number }>('select marked_mask m from public.cards where id = $1', [cardId]))[0].m

/** A card (of `p`) whose four corners are all drawn, lowest card_no first. */
function cornersCard(cards: SnapshotCard[], drawn: Set<number>): SnapshotCard | undefined {
  return cards.find((c) => CORNERS.every((i) => drawn.has(c.numbers[i])))
}

/**
 * Manual room, stages [four_corners (quota, tie), full], players with 6 cards;
 * draws until every player has a card with the 4 corners out, then each player
 * marks 3 of the 4 corners. Returns the 4th-corner index per player.
 */
async function cornersReady(n: number, quota: number, tie: 'all' | 'random', autoPause: boolean, offset: number) {
  const host = await signIn()
  const room = await createRoom(
    host,
    manual({
      cards_per_player: 6,
      auto_pause_on_win: autoPause,
      stages: [
        stage({ pattern_key: 'four_corners', winners_quota: quota, tie_rule: tie }),
        stage({ pattern_key: 'full', winners_quota: 1, allow_repeat_winner: true }),
      ],
    }),
  )
  const ps = await joinAll(room.code, users.slice(offset, offset + n))
  await rpc(host, 'start_game', { p_room_id: room.room_id })
  const cards = await Promise.all(ps.map(async (p) => (await state(p, room.room_id)).my_cards))
  await drawUntil(host, room.room_id, (d) => cards.every((cs) => cornersCard(cs, d)))
  const drawn = new Set(await dbDraws(room.room_id))
  const chosen = cards.map((cs) => cornersCard(cs, drawn)!)
  expect(chosen.every(Boolean), 'every player has a corners card before ball 75').toBe(true)
  const v0 = await roomVersion(room.room_id)
  await Promise.all(
    ps.map(async (p, i) => {
      for (const idx of CORNERS.slice(0, 3)) {
        const r = await markCell(p, chosen[i].id, idx)
        expect(r.new_winners).toBe(0)
      }
    }),
  )
  expect(await roomVersion(room.room_id), 'non-winning marks never bump rooms.version').toBe(v0)
  expect(await winnersOf(room.room_id)).toEqual([])
  return { host, room, ps, chosen }
}

describe('C1. who may mark', () => {
  let host: User
  let room: Room
  let a: Player
  let b: Player
  let viewer: User
  let outsider: User
  let cardA: SnapshotCard
  let idxA: number

  beforeAll(async () => {
    host = await signIn()
    room = await createRoom(host, manual({ stages: [stage({ pattern_key: 'full' })] }))
    ;[a, b] = await joinAll(room.code, users.slice(0, 2))
    viewer = await signIn()
    await rpc(viewer, 'join_as_viewer', { p_code: room.code, p_viewer_key: room.viewer_key })
    outsider = await signIn()
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    cardA = (await state(a, room.room_id)).my_cards[0]
    await drawUntil(host, room.room_id, (d) => cardA.numbers.some((n, i) => i !== 12 && d.has(n)))
    const drawn = new Set(await dbDraws(room.room_id))
    idxA = cardA.numbers.findIndex((n, i) => i !== 12 && drawn.has(n))
  })

  it('other player, host, viewer, outsider, unknown card → not_member; anon → 42501; nothing written', async () => {
    const before = await maskOf(cardA.id)
    expect(before).toBe(4096)
    for (const [who, u] of [
      ['other player', b],
      ['host', host],
      ['viewer', viewer],
      ['outsider', outsider],
    ] as const) {
      expect(await errCode(u, 'mark_cell', { p_card_id: cardA.id, p_index: idxA, p_marked: true }), who).toBe('not_member')
      expect(await errCode(u, 'mark_cell', { p_card_id: cardA.id, p_index: idxA, p_marked: false }), `${who} unmark`).toBe('not_member')
    }
    expect(await errCode(a, 'mark_cell', { p_card_id: uuid(), p_index: idxA, p_marked: true })).toBe('not_member')
    const anon = await rpcError(newClient(), 'mark_cell', { p_card_id: cardA.id, p_index: idxA, p_marked: true })
    expect(anon?.pgCode).toBe('42501')
    expect(await maskOf(cardA.id)).toBe(before)
    // the owner can
    const r = await markCell(a, cardA.id, idxA)
    expect(r).toMatchObject({ card_id: cardA.id, marked_mask: 4096 | (1 << idxA), new_winners: 0 })
    expect(await maskOf(cardA.id)).toBe(4096 | (1 << idxA))
  })

  it("privacy: other players and the viewer cannot read someone else's marked_mask (table RLS + snapshot); host can (by design)", async () => {
    const rb = await b.client.from('cards').select('id, marked_mask').eq('room_id', room.room_id)
    expect(rb.error).toBeNull()
    expect(rb.data!.some((c) => c.id === cardA.id)).toBe(false)
    const sb = await state(b, room.room_id)
    expect(sb.my_cards.every((c) => c.player_id === b.playerId)).toBe(true)
    expect(JSON.stringify(sb).includes(cardA.id)).toBe(false)
    const rv = await viewer.client.from('cards').select('id, marked_mask').eq('room_id', room.room_id)
    expect(rv.data).toEqual([])
    expect((await state(viewer, room.room_id)).my_cards).toEqual([])
    const ra = await a.client.from('cards').select('id, marked_mask').eq('room_id', room.room_id)
    expect(ra.data).toEqual([{ id: cardA.id, marked_mask: 4096 | (1 << idxA) }])
    const rh = await host.client.from('cards').select('id, marked_mask').eq('room_id', room.room_id)
    expect(rh.data!.length).toBe(2) // host reads every card (docs/architecture.md RLS: owner OR host OR winner)
  })
})

describe('C2. when marking is allowed', () => {
  it('lobby → invalid_state; automatic room → invalid_state (mask untouched); paused → OK; finished → room_finished', async () => {
    const host = await signIn()
    const room = await createRoom(host, manual({ stages: [stage({ pattern_key: 'full' })] }))
    const [p] = await joinAll(room.code, users.slice(2, 3))
    const card = (await state(p, room.room_id)).my_cards[0]
    expect(card.marked_mask).toBe(4096)
    expect(await errCode(p, 'mark_cell', { p_card_id: card.id, p_index: 0, p_marked: true })).toBe('invalid_state')

    // automatic room, running, with the number drawn
    const h2 = await signIn()
    const auto = await createRoom(h2, config({ stages: [stage({ pattern_key: 'full' })] }))
    const [p2] = await joinAll(auto.code, users.slice(3, 4))
    await rpc(h2, 'start_game', { p_room_id: auto.room_id })
    const c2 = (await state(p2, auto.room_id)).my_cards[0]
    await drawUntil(h2, auto.room_id, (d) => d.has(c2.numbers[0]))
    expect(await errCode(p2, 'mark_cell', { p_card_id: c2.id, p_index: 0, p_marked: true })).toBe('invalid_state')
    expect(await errCode(p2, 'mark_cell', { p_card_id: c2.id, p_index: 0, p_marked: false })).toBe('invalid_state')
    expect(await maskOf(c2.id)).toBe(4096)
    await playGame(h2, auto.room_id)
    expect((await dbCards(auto.room_id)).every((c) => c.marked_mask === 4096)).toBe(true)
    expect((await winnersOf(auto.room_id)).length).toBeGreaterThan(0) // automatic room still wins by itself

    // manual room: paused (manual pause) allows marking, finished does not
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    await drawUntil(host, room.room_id, (d) => d.has(card.numbers[0]))
    await rpc(host, 'pause_game', { p_room_id: room.room_id })
    const r = await markCell(p, card.id, 0)
    expect(r.marked_mask).toBe(4096 | 1)
    expect(r.new_winners).toBe(0)
    await rpc(host, 'finish_game', { p_room_id: room.room_id })
    expect(await errCode(p, 'mark_cell', { p_card_id: card.id, p_index: 0, p_marked: false })).toBe('room_finished')
    expect(await errCode(p, 'mark_cell', { p_card_id: card.id, p_index: 0, p_marked: true })).toBe('room_finished')
    expect(await maskOf(card.id)).toBe(4096 | 1)
  })
})

describe('C3. what can be marked', () => {
  it('undrawn → number_not_drawn; bad index/flag → invalid_state; index 12 no-op; unmark; double mark idempotent', async () => {
    const host = await signIn()
    const room = await createRoom(host, manual({ stages: [stage({ pattern_key: 'full' })] }))
    const [p] = await joinAll(room.code, users.slice(4, 5))
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    const card = (await state(p, room.room_id)).my_cards[0]
    await drawUntil(host, room.room_id, (d) => card.numbers.filter((n, i) => i !== 12 && d.has(n)).length >= 2)
    const drawn = new Set(await dbDraws(room.room_id))
    const yes = card.numbers.map((n, i) => (i !== 12 && drawn.has(n) ? i : -1)).filter((i) => i >= 0)
    const no = card.numbers.map((n, i) => (i !== 12 && !drawn.has(n) ? i : -1)).filter((i) => i >= 0)
    expect(yes.length).toBeGreaterThanOrEqual(2)
    expect(no.length).toBeGreaterThan(0)
    const args = (i: unknown, m: unknown = true) => ({ p_card_id: card.id, p_index: i, p_marked: m })

    for (const i of no) expect(await errCode(p, 'mark_cell', args(i)), `undrawn index ${i}`).toBe('number_not_drawn')
    for (const i of [-1, 25, 100, null]) expect(await errCode(p, 'mark_cell', args(i)), `index ${i}`).toBe('invalid_state')
    expect(await errCode(p, 'mark_cell', args(yes[0], null))).toBe('invalid_state')
    expect(await maskOf(card.id)).toBe(4096)

    expect((await markCell(p, card.id, 12, true)).marked_mask).toBe(4096)
    expect((await markCell(p, card.id, 12, false)).marked_mask).toBe(4096) // free cell cannot be unmarked
    const m1 = await markCell(p, card.id, yes[0])
    expect(m1.marked_mask).toBe(4096 | (1 << yes[0]))
    const m2 = await markCell(p, card.id, yes[0]) // double tap
    expect(m2.marked_mask).toBe(m1.marked_mask)
    const m3 = await markCell(p, card.id, yes[1])
    expect(m3.marked_mask).toBe(4096 | (1 << yes[0]) | (1 << yes[1]))
    const u1 = await markCell(p, card.id, yes[0], false)
    expect(u1.marked_mask).toBe(4096 | (1 << yes[1]))
    const u2 = await markCell(p, card.id, no[0], false) // unmarking an unmarked/undrawn cell is a no-op
    expect(u2.marked_mask).toBe(u1.marked_mask)
    expect(await maskOf(card.id)).toBe(u1.marked_mask)
    // parallel double tap of the same cell
    const both = await Promise.all([markCell(p, card.id, yes[0]), markCell(p, card.id, yes[0])])
    expect(both.map((x) => x.marked_mask)).toEqual([m3.marked_mask, m3.marked_mask])
    expect(await maskOf(card.id)).toBe(m3.marked_mask)
    // the DB constraint keeps bit 12 even for a direct write attempt via the API (RLS blocks writes anyway)
    const w = await p.client.from('cards').update({ marked_mask: 0 }).eq('id', card.id).select()
    expect(w.error).not.toBeNull()
  })
})

describe('C4. only marked cells count', () => {
  it('manual room: 75 balls drawn, nobody marks → no winner at all (an automatic room would have had winners)', async () => {
    const host = await signIn()
    const stages = [stage({ pattern_key: 'line_h', winners_quota: 1 }), stage({ pattern_key: 'full', allow_repeat_winner: true })]
    const room = await createRoom(host, manual({ cards_per_player: 2, stages }))
    const ps = await joinAll(room.code, users.slice(5, 9))
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    const res = await playGame(host, room.room_id)
    expect(res).toHaveLength(75)
    expect(res.every((d) => d.new_winners === 0)).toBe(true)
    expect(await winnersOf(room.room_id)).toEqual([])
    const s = await state(ps[0], room.room_id)
    expect(s.stages.map((x) => x.status)).toEqual(['active', 'pending'])
    // every card is complete on the drawn numbers, but nothing was marked
    const drawn = await dbDraws(room.room_id)
    const cards = await dbCards(room.room_id)
    expect(cards.every((c) => matches(markedMask(c.numbers, drawn), PATTERNS.full.masks))).toBe(true)
    expect(cards.every((c) => c.marked_mask === 4096)).toBe(true)
    expect(await errCode(host, 'draw_next', { p_room_id: room.room_id, p_request_id: uuid(), p_expected_seq: 75 })).not.toBe('OK')
  })
})

describe('C5. the winning mark', () => {
  it('3 corners: no winner, no version bump, no doorbell; 4th corner: winner at once (new_winners=1), version bumped, auto-pause, doorbell; unmark keeps the prize; marks persist', async () => {
    const host = await signIn()
    const room = await createRoom(
      host,
      manual({
        cards_per_player: 6,
        auto_pause_on_win: true,
        stages: [stage({ pattern_key: 'four_corners', winners_quota: 1 }), stage({ pattern_key: 'full', allow_repeat_winner: true })],
      }),
    )
    const [a, b] = await joinAll(room.code, users.slice(9, 11))
    const sub = await subscribeRoom(b, room.room_id)
    expect(sub.status).toBe('SUBSCRIBED')
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    expect(await warmUp(sub, async () => {
      await rpc(host, 'pause_game', { p_room_id: room.room_id })
      await rpc(host, 'resume_game', { p_room_id: room.room_id })
    })).toBe(true)
    const cardsA = (await state(a, room.room_id)).my_cards
    const cardsB = (await state(b, room.room_id)).my_cards
    // also wait for B to have a corners card: B never marks, so B must NOT win
    const seq = await drawUntil(host, room.room_id, (d) => !!cornersCard(cardsA, d) && !!cornersCard(cardsB, d))
    const drawn = new Set(await dbDraws(room.room_id))
    const x = cornersCard(cardsA, drawn)!
    expect(cornersCard(cardsB, drawn)).toBeDefined()

    const v0 = await roomVersion(room.room_id)
    await sleep(1000) // let pending doorbells (draws) arrive
    const ev0 = sub.events.length
    let mask = 4096
    for (const idx of CORNERS.slice(0, 3)) {
      const r = await markCell(a, x.id, idx)
      mask |= 1 << idx
      expect(r).toMatchObject({ marked_mask: mask, new_winners: 0, version: v0 })
    }
    expect(await roomVersion(room.room_id)).toBe(v0)
    expect(await waitFor(() => sub.events.length > ev0, 1500)).toBe(false) // no doorbell for a silent mark

    const t0 = Date.now()
    const win = await markCell(a, x.id, CORNERS[3])
    mask |= 1 << CORNERS[3]
    expect(win.new_winners).toBe(1)
    expect(win.marked_mask).toBe(mask)
    expect(win.version).toBeGreaterThan(v0)
    expect(await roomVersion(room.room_id)).toBe(win.version)
    const ws = await winnersOf(room.room_id)
    expect(ws).toHaveLength(1)
    expect(ws[0]).toMatchObject({ player_id: a.playerId, card_id: x.id, draw_seq: seq, position: 1, tie_size: 1, selection: 'auto' })
    // doorbell to the other player with the new version and the auto-pause
    expect(await waitFor(() => sub.events.some((e) => e.version >= win.version && e.status === 'paused'), 8000)).toBe(true)
    console.info(`[C5] doorbell for the winning mark reached the other player in ${Date.now() - t0} ms`)
    const sb = await state(b, room.room_id)
    expect(sb.room).toMatchObject({ status: 'paused', pause_reason: 'stage_won' })
    expect(sb.winners.map((w) => w.player_id)).toEqual([a.playerId])
    expect(sb.winner_cards).toEqual([expect.objectContaining({ id: x.id, marked_mask: mask })])

    // unmark after winning: prize kept, version unchanged
    const un = await markCell(a, x.id, CORNERS[0], false)
    expect(un.marked_mask).toBe(mask & ~1)
    expect(un.new_winners).toBe(0)
    expect(un.version).toBe(win.version)
    expect(await winnersOf(room.room_id)).toHaveLength(1)
    // persistence: a "refreshed" device gets the same marks from the DB
    const again = await restoreSession(a.session)
    const sa = await state(again, room.room_id)
    expect(sa.my_cards.find((c) => c.id === x.id)!.marked_mask).toBe(mask & ~1)
    expect(sa.my_cards.filter((c) => c.id !== x.id).every((c) => c.marked_mask === 4096)).toBe(true)
    // resume: stage 2 (full) starts; nobody has marked a full card → no winner
    const rs = await rpc<{ status: string; new_winners: number }>(host, 'resume_game', { p_room_id: room.room_id })
    expect(rs).toMatchObject({ status: 'running', new_winners: 0 })
    expect(await stageTimelineProblems(room.room_id)).toEqual([])
    expect(await sqlInvalidWinners(room.room_id)).toEqual([])
  })

  it('marks made while paused are evaluated on resume (tie rule applies: all / random)', async () => {
    const [all, rnd] = await Promise.all([cornersReady(4, 3, 'all', true, 11), cornersReady(4, 2, 'random', true, 15)])
    for (const [ctx, quota] of [
      [all, 3],
      [rnd, 2],
    ] as const) {
      const { host, room, ps, chosen } = ctx
      const first = await markCell(ps[0], chosen[0].id, CORNERS[3])
      expect(first.new_winners).toBe(1)
      expect((await state(host, room.room_id)).room).toMatchObject({ status: 'paused', pause_reason: 'stage_won' })
      const v = await roomVersion(room.room_id)
      const during = await Promise.all([1, 2].map((i) => markCell(ps[i], chosen[i].id, CORNERS[3])))
      expect(during.map((r) => r.new_winners)).toEqual([0, 0]) // paused: not evaluated yet
      expect(await roomVersion(room.room_id)).toBe(v)
      expect(await winnersOf(room.room_id)).toHaveLength(1)
      const r = await rpc<{ status: string; new_winners: number }>(host, 'resume_game', { p_room_id: room.room_id })
      const ws = await winnersOf(room.room_id)
      expect(ws).toHaveLength(quota)
      const late = ws.slice(1)
      expect(late.every((w) => w.tie_size === 2)).toBe(true)
      expect(late.every((w) => w.selection === (quota === 3 ? 'auto' : 'tie_random'))).toBe(true)
      expect(late.every((w) => [ps[1].playerId, ps[2].playerId].includes(w.player_id))).toBe(true)
      expect(ws.some((w) => w.player_id === ps[3].playerId)).toBe(false) // never marked the 4th corner
      expect(r).toMatchObject({ new_winners: quota - 1, status: 'paused' }) // quota full → paused before stage 2
      expect(await stageTimelineProblems(room.room_id)).toEqual([])
    }
  })
})

describe('C6. concurrency', () => {
  it('players completing on the same ball by marking in parallel: exactly `quota` winners (first come), no duplicates, no deadlock', async () => {
    const quotas = [1, 2, 1, 2, 3]
    const ctxs = await Promise.all(quotas.map((qt, i) => cornersReady(4, qt, 'all', false, (i * 4) % 30)))
    const lines: string[] = []
    for (let i = 0; i < ctxs.length; i++) {
      const { room, ps, chosen } = ctxs[i]
      const seq = (await q<{ s: number }>('select last_draw_seq s from public.rooms where id = $1', [room.room_id]))[0].s
      const res = await Promise.allSettled(ps.map((p, j) => markCell(p, chosen[j].id, CORNERS[3])))
      expect(res.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled', 'fulfilled'])
      const vals = res.map((r) => (r as PromiseFulfilledResult<MarkCellResult>).value)
      const ws = (await winnersOf(room.room_id)).filter((w) => w.position === 1)
      expect(ws).toHaveLength(quotas[i])
      expect(new Set(ws.map((w) => w.player_id)).size).toBe(quotas[i])
      expect(ws.every((w) => w.draw_seq === seq && w.tie_size === 1)).toBe(true)
      // the players whose call reported a win are exactly the winners
      const reported = ps.filter((_, j) => vals[j].new_winners > 0).map((p) => p.playerId).sort()
      expect(reported).toEqual(ws.map((w) => w.player_id).sort())
      expect(vals.reduce((s, v) => s + v.new_winners, 0)).toBe(quotas[i])
      expect(await stageTimelineProblems(room.room_id)).toEqual([])
      lines.push(`quota ${quotas[i]}: winners ${ws.length}/4 completers`)
    }
    console.info(`[C6] ${lines.join('; ')}`)
  })

  it('double tap of the winning cell (two identical calls in parallel) → one winner, one new_winners=1', async () => {
    const { room, ps, chosen } = await cornersReady(2, 1, 'all', false, 20)
    const res = await Promise.all([markCell(ps[0], chosen[0].id, CORNERS[3]), markCell(ps[0], chosen[0].id, CORNERS[3])])
    expect(res.map((r) => r.new_winners).sort()).toEqual([0, 1])
    expect(res[0].marked_mask).toBe(res[1].marked_mask)
    const ws = await winnersOf(room.room_id)
    expect(ws.filter((w) => w.position === 1).map((w) => w.player_id)).toEqual([ps[0].playerId])
  })

  it('host draws the whole game while 10 players mark every drawn number in parallel: consistent, no deadlock, only expected errors', async () => {
    const host = await signIn()
    const room = await createRoom(host, manual({ cards_per_player: 2, stages: PRESETS.find((p) => p.id === 'natal')!.stages() }))
    const ps = await joinAll(room.code, users.slice(20, 30))
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    const errors = new Map<string, number>()
    const bump = (c: string) => errors.set(c, (errors.get(c) ?? 0) + 1)
    let marks = 0
    let finished = false
    // the game can also end by a player's mark (last stage won) between two draws
    const hostLoop = (async () => {
      try {
        let seq = 0
        while (seq < 75) {
          const e = await rpcError(host, 'draw_next', { p_room_id: room.room_id, p_request_id: uuid(), p_expected_seq: seq })
          if (e) {
            expect(e.code).toBe('room_finished')
            break
          }
          seq++
        }
      } finally {
        finished = true
      }
    })()
    const playerLoop = async (p: Player) => {
      const marked = new Set<string>()
      while (!finished) {
        const s = await state(p, room.room_id)
        if (s.room.status === 'finished') break
        const drawn = new Set(s.draws.map((d) => d.number))
        for (const c of s.my_cards) {
          for (let i = 0; i < 25; i++) {
            if (i === 12 || !drawn.has(c.numbers[i]) || marked.has(`${c.id}:${i}`)) continue
            const e = await rpcError(p, 'mark_cell', { p_card_id: c.id, p_index: i, p_marked: true })
            if (e) bump(e.code)
            else {
              marks++
              marked.add(`${c.id}:${i}`)
            }
          }
        }
      }
    }
    await Promise.all([hostLoop, ...ps.map(playerLoop)])
    const unexpected = [...errors.keys()].filter((c) => c !== 'room_finished')
    expect(unexpected, JSON.stringify([...errors])).toEqual([])
    const ws = await winnersOf(room.room_id)
    expect(ws.length).toBeGreaterThan(0)
    expect(await stageTimelineProblems(room.room_id)).toEqual([])
    expect(await sqlInvalidWinners(room.room_id)).toEqual([])
    const dup = await q('select stage_id, player_id from public.winners where room_id = $1 group by 1, 2 having count(*) > 1', [room.room_id])
    expect(dup).toEqual([])
    // every winner card's own marks (∩ drawn) complete its stage pattern
    const drawn = await dbDraws(room.room_id)
    const cards = new Map((await dbCards(room.room_id)).map((c) => [c.id, c]))
    const stages = await q<{ id: string; masks: number[]; winners_quota: number }>('select id, masks, winners_quota from public.stages where room_id = $1', [room.room_id])
    for (const w of ws) {
      const c = cards.get(w.card_id)!
      const st = stages.find((s) => s.id === w.stage_id)!
      expect(matches(c.marked_mask & markedMask(c.numbers, drawn), st.masks)).toBe(true)
    }
    // quota respected: before the last batch of each stage, fewer than `quota` winners
    for (const st of stages) {
      const sw = ws.filter((w) => w.stage_id === st.id)
      if (sw.length === 0) continue
      const lastSeq = sw[sw.length - 1].draw_seq
      expect(sw.filter((w) => w.draw_seq < lastSeq).length).toBeLessThan(st.winners_quota)
    }
    console.info(`[C6] host drew ${drawn.length} balls while 10 players made ${marks} marks; winners ${ws.length}; errors ${JSON.stringify([...errors])}`)
  }, 120_000)
})

describe('C7. BUG candidates', () => {
  it('regression (C-BUG-1): manual marking — ball 75 can still be marked and wins (the game does not end on its own)', async () => {
    // 1 diligent player (marks every drawn number at once), stage "Cartela cheia".
    // If the card needs the very last ball, the player can never claim it.
    for (let attempt = 0; attempt < 10; attempt++) {
      const host = await signIn()
      const room = await createRoom(host, manual({ stages: [stage({ pattern_key: 'full', allow_repeat_winner: true })] }))
      const [p] = await joinAll(room.code, users.slice(30, 31))
      await rpc(host, 'start_game', { p_room_id: room.room_id })
      const card = (await state(p, room.room_id)).my_cards[0]
      let seq = 0
      let won = false
      let d: DrawResult
      while (seq < 74 && !won) {
        d = await draw(host, room.room_id, seq)
        seq = d.seq
        const i = card.numbers.indexOf(d.number)
        if (i >= 0 && i !== 12) won = (await markCell(p, card.id, i)).new_winners > 0
      }
      if (won) continue // won before the last ball: not the case under test
      d = await draw(host, room.room_id, 74)
      const i = card.numbers.indexOf(d.number)
      if (i < 0) continue // the last ball is not on the card (the player already won earlier)
      console.info(`[BUG-75] attempt ${attempt + 1}: ball 75 (${d.number}) is the last missing number; room_status after the draw = ${d.room_status}`)
      // Expected (rules §3.1: "pode marcar um número antigo a qualquer momento da
      // partida"; "quem marcar a última casa do padrão ganha na hora"): the player
      // can still mark ball 75 and wins, as an automatic card would at ball 75.
      const e = await rpcError(p, 'mark_cell', { p_card_id: card.id, p_index: i, p_marked: true })
      expect(e?.code ?? 'OK', 'marking ball 75 must be possible').toBe('OK')
      expect(await winnersOf(room.room_id)).toHaveLength(1)
      return
    }
    throw new Error('scenario not reproduced in 10 attempts (the last ball was never the missing number)')
  }, 120_000)
})

describe('D. performance sanity', () => {
  it('30 players × 2 cards, each marking once per ball, host drawing concurrently, whole game: latency p50/p95', async () => {
    const host = await signIn()
    const room = await createRoom(
      host,
      manual({ cards_per_player: 2, auto_pause_on_win: false, stages: PRESETS.find((p) => p.id === 'natal')!.stages() }),
    )
    const ps = await joinAll(room.code, users.slice(0, 30))
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    const cards = await Promise.all(ps.map(async (p) => (await state(p, room.room_id)).my_cards))
    const marked = ps.map(() => [] as { card: string; idx: number }[])
    const markMs: number[] = []
    const drawMs: number[] = []
    const errs = new Map<string, number>()
    let seq = 0
    let pending: number | null = null // ball whose marks run concurrently with the next draw
    let status = 'running'
    const timed = async <T>(arr: number[], f: () => Promise<T>) => {
      const t = performance.now()
      try {
        return await f()
      } finally {
        arr.push(performance.now() - t)
      }
    }
    const markFor = (ball: number) =>
      ps.map(async (p, i) => {
        let target: { card: string; idx: number } | undefined
        for (const c of cards[i]) {
          const idx = c.numbers.indexOf(ball)
          if (idx >= 0 && idx !== 12) target = { card: c.id, idx }
        }
        if (target) marked[i].push(target)
        else target = marked[i][marked[i].length - 1] ?? { card: cards[i][0].id, idx: 12 } // re-tap (idempotent)
        const t = target
        try {
          await timed(markMs, () => markCell(p, t.card, t.idx))
        } catch (e) {
          const code = (e as { code?: string }).code ?? String(e)
          errs.set(code, (errs.get(code) ?? 0) + 1)
        }
      })
    const t0 = Date.now()
    while (status === 'running' && seq < 75) {
      const ball: number | null = pending
      const [d]: [DrawResult | null, ...unknown[]] = await Promise.all([
        timed(drawMs, () => draw(host, room.room_id, seq)).catch((e: { code?: string }) => {
          if (e.code !== 'room_finished') throw e // a mark may have won the last stage meanwhile
          return null
        }),
        ...(ball !== null ? markFor(ball) : []),
      ])
      pending = null
      if (!d) {
        status = 'finished'
        break
      }
      seq = d.seq
      pending = d.number
      status = d.room_status
    }
    if (pending !== null) await Promise.all(markFor(pending))
    const total = Date.now() - t0
    const ws = await winnersOf(room.room_id)
    const fmt = (xs: number[]) => `p50 ${percentile(xs, 50).toFixed(1)} ms, p95 ${percentile(xs, 95).toFixed(1)} ms, max ${Math.max(...xs).toFixed(1)} ms (n=${xs.length})`
    console.info(
      `[D] ${seq} balls, ${markMs.length} mark_cell calls, ${ws.length} winners, status ${status}, total ${total} ms\n` +
        `    mark_cell: ${fmt(markMs)}\n    draw_next: ${fmt(drawMs)}\n    errors: ${JSON.stringify([...errs])}`,
    )
    expect([...errs.keys()].filter((c) => c !== 'room_finished')).toEqual([])
    expect(await stageTimelineProblems(room.room_id)).toEqual([])
    expect(await sqlInvalidWinners(room.room_id)).toEqual([])
    expect(percentile(markMs, 95)).toBeLessThan(1500)
    expect(percentile(drawMs, 95)).toBeLessThan(1500)
  }, 180_000)
})
