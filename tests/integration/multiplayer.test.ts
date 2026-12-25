/**
 * Multiplayer: ≥30 players (40), card generation, a full 75-draw game watched by
 * every player, and the stage rules (quota, one prize per player per stage,
 * allow_repeat_winner, tie 'all' / 'random', auto-pause, no-auto-pause chain,
 * last stage → finished, no draws after finish).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { isValidCard } from '../../src/engine'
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
  playGame,
  q,
  roomVersion,
  rpc,
  signIn,
  signInMany,
  simulateRoom,
  simulationMismatches,
  snapshotWinnerProblems,
  sqlInvalidWinners,
  stage,
  state,
  type User,
  uuid,
} from './helpers'

const N = 40
let users: User[] = []

beforeAll(async () => {
  await assertStackUp()
  users = await signInMany(N)
})

afterAll(async () => {
  await cleanupClients()
  await closeDb()
})

/** Comparable part of a snapshot that must be identical for every member. */
function shared(s: RoomSnapshot) {
  return JSON.stringify({
    version: s.version,
    room: s.room,
    stages: s.stages,
    draws: s.draws,
    winners: s.winners,
    winner_cards: s.winner_cards,
    total_cards: s.total_cards,
  })
}

async function verifyAllWinners(roomId: string, viewer: User) {
  expect(await sqlInvalidWinners(roomId)).toEqual([])
  const snap = await state(viewer, roomId)
  expect(snapshotWinnerProblems(snap)).toEqual([])
  const sim = await simulateRoom(roomId)
  expect(await simulationMismatches(roomId, sim)).toEqual([])
  // one prize per player per stage (also a DB unique constraint)
  const dup = await q('select stage_id, player_id from public.winners where room_id = $1 group by 1, 2 having count(*) > 1', [roomId])
  expect(dup).toEqual([])
  return { snap, sim }
}

describe('multiplayer: joining', () => {
  it(`${N} players join concurrently → distinct players, valid distinct cards, card_no 1..${N}`, async () => {
    const host = await signIn()
    const room = await createRoom(host, config())
    const v0 = await roomVersion(room.room_id)
    const t0 = Date.now()
    const players = await joinAll(room.code, users)
    console.info(`[metrics] ${N} concurrent joins: ${Date.now() - t0} ms`)

    expect(new Set(players.map((p) => p.playerId)).size).toBe(N)
    const cards = await q<{ player_id: string; card_no: number; numbers: number[] }>(
      'select player_id, card_no, numbers from public.cards where room_id = $1 order by card_no',
      [room.room_id],
    )
    expect(cards).toHaveLength(N)
    expect(cards.map((c) => c.card_no)).toEqual(Array.from({ length: N }, (_, i) => i + 1))
    expect(cards.every((c) => isValidCard(c.numbers))).toBe(true)
    expect(new Set(cards.map((c) => c.numbers.join(','))).size).toBe(N)
    expect(new Set(cards.map((c) => c.player_id)).size).toBe(N)
    // each join bumps version exactly once
    expect(await roomVersion(room.room_id)).toBe(v0 + N)

    // Every player sees exactly their own card in the snapshot; host sees all players.
    const snaps = await Promise.all(players.map((p) => state(p, room.room_id)))
    snaps.forEach((s, i) => {
      expect(s.me.role).toBe('player')
      expect(s.me.player_id).toBe(players[i].playerId)
      expect(s.my_cards).toHaveLength(1)
      expect(s.my_cards[0].player_id).toBe(players[i].playerId)
      expect(s.players).toHaveLength(N)
      expect(s.total_cards).toBe(N)
    })
    const hostSnap = await state(host, room.room_id)
    expect(hostSnap.me.role).toBe('host')
    expect(hostSnap.my_cards).toEqual([])

    // Re-joining is idempotent (same player, same card, no version bump).
    const v1 = await roomVersion(room.room_id)
    const again = await rpc<{ player_id: string }>(players[0], 'join_room', { p_code: room.code, p_name: 'Outro nome' })
    expect(again.player_id).toBe(players[0].playerId)
    expect(await roomVersion(room.room_id)).toBe(v1)
  })

  it(`cards_per_player=3: ${N} concurrent joins → ${N * 3} distinct valid cards, 3 per player, card_no 1..${N * 3}`, async () => {
    const host = await signIn()
    const room = await createRoom(host, config({ cards_per_player: 3 }))
    const players = await joinAll(room.code, users)
    const rows = await q<{ player_id: string; card_no: number; numbers: number[] }>(
      'select player_id, card_no, numbers from public.cards where room_id = $1 order by card_no',
      [room.room_id],
    )
    expect(rows).toHaveLength(N * 3)
    expect(rows.map((c) => c.card_no)).toEqual(Array.from({ length: N * 3 }, (_, i) => i + 1))
    expect(rows.every((c) => isValidCard(c.numbers))).toBe(true)
    expect(new Set(rows.map((c) => c.numbers.join(','))).size).toBe(N * 3)
    const perPlayer = new Map<string, number>()
    for (const r of rows) perPlayer.set(r.player_id, (perPlayer.get(r.player_id) ?? 0) + 1)
    expect([...perPlayer.values()].every((n) => n === 3)).toBe(true)
    expect(perPlayer.size).toBe(N)
    const s = await state(players[7], room.room_id)
    expect(s.my_cards).toHaveLength(3)
    expect(s.my_cards.every((c) => c.player_id === players[7].playerId)).toBe(true)
    expect(s.players.every((p) => p.card_count === 3)).toBe(true)
  })
})

describe('multiplayer: verification helpers (negative control)', () => {
  it('snapshotWinnerProblems flags a winner recorded too early or too late', async () => {
    const host = await signIn()
    const room = await createRoom(host, config({ stages: [stage({ pattern_key: 'line_any', winners_quota: 50, tie_rule: 'all' })] }))
    const players = await joinAll(room.code, users.slice(0, 10))
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    // draw until some winner exists, then one more draw (so draw_seq+1 exists)
    let seq = 0
    for (;;) {
      const d = await draw(host, room.room_id, seq)
      seq = d.seq
      if (d.new_winners > 0 && seq > 1) break
    }
    await draw(host, room.room_id, seq)
    const snap = await state(players[0], room.room_id)
    expect(snap.winners.length).toBeGreaterThan(0)
    expect(snapshotWinnerProblems(snap)).toEqual([])
    const w = snap.winners.find((x) => x.draw_seq > 1 && x.draw_seq < snap.draws.length)!
    const early = { ...snap, winners: [{ ...w, draw_seq: w.draw_seq - 1 }] }
    expect(snapshotWinnerProblems(early).join()).toMatch(/NOT complete/)
    const late = { ...snap, winners: [{ ...w, draw_seq: w.draw_seq + 1 }] }
    expect(snapshotWinnerProblems(late).join()).toMatch(/already complete/)
    const sim = await simulateRoom(room.room_id)
    expect(sim.expected.size).toBe(snap.winners.length)
  })
})

describe('multiplayer: full 75-draw game watched by every player', () => {
  it(
    `${N} players see identical draws/version after each of 75 draws; draws contiguous, unique, monotonic; winners valid`,
    async () => {
      const host = await signIn()
      // Last stage never completes (quota 50 > 40 players), so all 75 balls are drawn.
      const room = await createRoom(
        host,
        config({
          cards_per_player: 1,
          auto_pause_on_win: false,
          stages: [
            stage({ pattern_key: 'line_h', winners_quota: 3, tie_rule: 'random' }),
            stage({ pattern_key: 'four_corners', winners_quota: 2, tie_rule: 'all' }),
            stage({ pattern_key: 'full', winners_quota: 50, allow_repeat_winner: true, tie_rule: 'all' }),
          ],
        }),
      )
      const players = await joinAll(room.code, users)
      await rpc(host, 'start_game', { p_room_id: room.room_id })

      let mismatches = 0
      let snapshotMs = 0
      const t0 = Date.now()
      const results = await playGame(host, room.room_id, {
        onDraw: async (d) => {
          const t = Date.now()
          const snaps = await Promise.all(players.map((p) => state(p, room.room_id)))
          snapshotMs += Date.now() - t
          const ref = shared(snaps[0])
          for (const s of snaps) if (shared(s) !== ref) mismatches++
          expect(snaps[0].room.last_draw_seq).toBe(d.seq)
          expect(snaps[0].draws).toHaveLength(d.seq)
          expect(snaps[0].draws[d.seq - 1].number).toBe(d.number)
        },
      })
      console.info(
        `[metrics] 75-draw game, ${N} players: total ${Date.now() - t0} ms, ${75 * N} snapshots in ${snapshotMs} ms`,
      )
      expect(mismatches).toBe(0)
      expect(results).toHaveLength(75)

      const draws = await q<{ seq: number; number: number; drawn_at: Date }>(
        'select seq, number, drawn_at from public.draws where room_id = $1 order by seq',
        [room.room_id],
      )
      expect(draws.map((d) => d.seq)).toEqual(Array.from({ length: 75 }, (_, i) => i + 1))
      expect([...draws.map((d) => d.number)].sort((a, b) => a - b)).toEqual(Array.from({ length: 75 }, (_, i) => i + 1))
      for (let i = 1; i < draws.length; i++) expect(draws[i].drawn_at.getTime()).toBeGreaterThan(draws[i - 1].drawn_at.getTime())
      expect(results.map((r) => r.number)).toEqual(draws.map((d) => d.number))

      // After the 75th number the room is finished automatically; a 76th draw is refused, nothing written
      expect(await errCode(host, 'draw_next', { p_room_id: room.room_id, p_request_id: uuid(), p_expected_seq: 75 })).toBe(
        'room_finished',
      )
      expect((await q('select 1 from public.draws where room_id = $1', [room.room_id])).length).toBe(75)

      const { snap } = await verifyAllWinners(room.room_id, players[0])
      // After 75 draws every card is full, so all 40 players won the 'full' stage.
      const fullStage = snap.stages[2]
      expect(snap.winners.filter((w) => w.stage_id === fullStage.id)).toHaveLength(N)
      expect(snap.stages[0].status).toBe('completed')
      expect(snap.stages[1].status).toBe('completed')
      expect(snap.winners.filter((w) => w.stage_id === snap.stages[0].id)).toHaveLength(3)
      // 'full' quota (50) > 40 players: never filled, so the room finishes itself after ball 75
      expect(snap.room.status).toBe('finished')
      expect(snap.room.finished_at).not.toBeNull()
    },
    240_000,
  )
})

describe('multiplayer: stage rules', () => {
  // Stage 1 'full' completes late; the next stages are then activated with many
  // draws already made, so nearly every player is a candidate at once → a tie
  // on the same draw is (practically) guaranteed for stage 2 and 3.
  const rulesStages = [
    stage({ pattern_key: 'full', winners_quota: 1, tie_rule: 'all', allow_repeat_winner: false }),
    stage({ pattern_key: 'line_h', winners_quota: 2, tie_rule: 'random', allow_repeat_winner: true }),
    stage({ pattern_key: 'line_v', winners_quota: 1, tie_rule: 'all', allow_repeat_winner: false }),
    stage({ pattern_key: 'four_corners', winners_quota: 3, tie_rule: 'all', allow_repeat_winner: true }),
  ]

  async function checkRules(roomId: string, viewer: User) {
    const { snap, sim } = await verifyAllWinners(roomId, viewer)
    const [s1, s2, s3, s4] = snap.stages
    const by = (id: string) => snap.winners.filter((w) => w.stage_id === id)
    // quota: stage 1 'all' may exceed only on a tie
    expect(by(s1.id).length).toBeGreaterThanOrEqual(1)
    if (by(s1.id).length > 1) expect(by(s1.id).every((w) => w.tie_size === by(s1.id).length)).toBe(true)
    // random tie: exactly quota winners selected among the tied, audited
    const w2 = by(s2.id)
    expect(w2).toHaveLength(2)
    expect(sim.randomTies).toBeGreaterThanOrEqual(1)
    expect(w2.every((w) => w.selection === 'tie_random' && w.tie_size > 2)).toBe(true)
    const audit = await q<{ details: { candidates: unknown[]; selected: unknown[]; slots: number } }>(
      `select details from public.audit_log where room_id = $1 and action = 'tie_break' and details->>'stage_id' = $2`,
      [roomId, s2.id],
    )
    expect(audit).toHaveLength(1)
    expect(audit[0].details.selected).toHaveLength(2)
    expect(audit[0].details.candidates.length).toBe(w2[0].tie_size)
    // tie 'all': every tied candidate wins, quota can be exceeded
    const w3 = by(s3.id)
    expect(w3.length).toBeGreaterThanOrEqual(1)
    expect(w3.every((w) => w.selection === 'auto' && w.tie_size === w3.length)).toBe(true)
    // allow_repeat_winner=false on stage 3: its winners had not won stage 1 or 2
    const earlier = new Set(snap.winners.filter((w) => w.stage_id === s1.id || w.stage_id === s2.id).map((w) => w.player_id))
    expect(by(s3.id).every((w) => !earlier.has(w.player_id))).toBe(true)
    // allow_repeat_winner=true on stage 4: repeat winners are allowed (and, after so many draws, expected)
    expect(by(s4.id).length).toBeGreaterThanOrEqual(3)
    return { snap, sim }
  }

  it('no auto-pause: completed stages chain on the same draw; last stage → finished; no draws after finish', async () => {
    const host = await signIn()
    const room = await createRoom(host, config({ cards_per_player: 3, auto_pause_on_win: false, stages: rulesStages }))
    const players = await joinAll(room.code, users.slice(0, 30))
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    const results = await playGame(host, room.room_id)
    expect(results.every((r) => r.room_status !== 'paused')).toBe(true)

    const { snap, sim } = await checkRules(room.room_id, players[0])
    const [s1, s2, s3] = snap.stages
    const firstSeq = (id: string) => Math.min(...snap.winners.filter((w) => w.stage_id === id).map((w) => w.draw_seq))
    // the chain: stage 2 and 3 were won on the very draw that completed stage 1
    expect(firstSeq(s2.id)).toBe(firstSeq(s1.id))
    expect(firstSeq(s3.id)).toBe(firstSeq(s1.id))
    // with 3 cards per player, a player wins with the lowest card_no among its complete cards (simulation checks it)
    expect(sim.problems).toEqual([])

    {
      expect(snap.stages.every((s) => s.status === 'completed')).toBe(true)
      expect(snap.room.status).toBe('finished')
      expect(snap.room.finished_at).not.toBeNull()
      expect(sim.finishedAt).toBe(snap.room.last_draw_seq)
      const last = results[results.length - 1]
      expect(last.room_status).toBe('finished')
      const n = snap.draws.length
      expect(
        await errCode(host, 'draw_next', { p_room_id: room.room_id, p_request_id: uuid(), p_expected_seq: n }),
      ).toBe('room_finished')
      expect(await errCode(host, 'resume_game', { p_room_id: room.room_id })).toBe('room_finished')
      expect(await errCode(host, 'pause_game', { p_room_id: room.room_id })).toBe('room_finished')
      expect((await state(host, room.room_id)).draws).toHaveLength(n)
      const fin = await q<{ details: { reason: string } }>(
        `select details from public.audit_log where room_id = $1 and action = 'game_finished'`,
        [room.room_id],
      )
      expect(fin.map((f) => f.details.reason)).toEqual(['all_stages_completed'])
      // the whole chain (stages 1→4) happened on a single draw
      expect(firstSeq(snap.stages[3].id)).toBe(firstSeq(s1.id))
    }
  }, 120_000)

  it('auto-pause: each won stage pauses (stage_won); resume activates and evaluates the next stage immediately', async () => {
    const host = await signIn()
    const room = await createRoom(host, config({ cards_per_player: 1, auto_pause_on_win: true, stages: rulesStages }))
    const players = await joinAll(room.code, users)
    await rpc(host, 'start_game', { p_room_id: room.room_id })

    let seq = 0
    let status = 'running'
    while (status === 'running' && seq < 75) {
      const d = await draw(host, room.room_id, seq)
      seq = d.seq
      status = d.room_status
    }
    expect(status).toBe('paused') // 'full' stage won at some draw ≤ 75
    let s = await state(players[0], room.room_id)
    expect(s.room.pause_reason).toBe('stage_won')
    expect(s.stages[0].status).toBe('completed')
    expect(s.stages[1].status).toBe('pending')
    const pausedAt = s.room.last_draw_seq

    // While paused nobody draws (not even the host)
    expect(await errCode(host, 'draw_next', { p_room_id: room.room_id, p_request_id: uuid(), p_expected_seq: seq })).toBe(
      'invalid_state',
    )
    // Resume → stage 2 activated and evaluated at the same draw: tie → random → paused again
    const r2 = await rpc<{ status: string; new_winners: number }>(host, 'resume_game', { p_room_id: room.room_id })
    expect(r2.new_winners).toBe(2)
    expect(r2.status).toBe('paused')
    s = await state(players[0], room.room_id)
    expect(s.stages[1].status).toBe('completed')
    expect(s.room.last_draw_seq).toBe(pausedAt)
    // Resume → stage 3 (tie 'all')
    const r3 = await rpc<{ status: string; new_winners: number }>(host, 'resume_game', { p_room_id: room.room_id })
    expect(r3.new_winners).toBeGreaterThanOrEqual(1)
    expect(r3.status).toBe('paused')
    // Resume → stage 4 (four corners, no repeat)
    let r4 = await rpc<{ status: string; new_winners: number }>(host, 'resume_game', { p_room_id: room.room_id })
    status = r4.status
    // keep playing until finished (each pause resumed)
    while (status !== 'finished' && seq < 75) {
      if (status === 'paused') {
        r4 = await rpc(host, 'resume_game', { p_room_id: room.room_id })
        status = r4.status
        continue
      }
      const d = await draw(host, room.room_id, seq)
      seq = d.seq
      status = d.room_status
    }
    const { snap } = await checkRules(room.room_id, players[0])
    const pauses = await q<{ n: number }>(
      `select count(*)::int n from public.audit_log where room_id = $1 and action = 'auto_paused'`,
      [room.room_id],
    )
    expect(pauses[0].n).toBeGreaterThanOrEqual(3)
    // last stage completed → finished even with auto-pause (nothing to resume)
    expect(snap.stages[3].status).toBe('completed')
    expect(r4.status).toBe('finished')
    expect(snap.room.status).toBe('finished')
    expect(snap.room.pause_reason).toBeNull()
    expect(snap.room.last_draw_seq).toBe(pausedAt) // stages 2..4 all decided on the draw that paused
  }, 120_000)

  it('auto-pause also when the stage got a winner but the quota is not full; manual pause/resume', async () => {
    const host = await signIn()
    const room = await createRoom(
      host,
      config({
        auto_pause_on_win: true,
        stages: [stage({ pattern_key: 'line_any', winners_quota: 50, tie_rule: 'all', allow_repeat_winner: false })],
      }),
    )
    const players = await joinAll(room.code, users.slice(0, 5))
    await rpc(host, 'start_game', { p_room_id: room.room_id })

    // manual pause / resume
    await draw(host, room.room_id, 0)
    const p = await rpc<{ status: string }>(host, 'pause_game', { p_room_id: room.room_id })
    expect(p.status).toBe('paused')
    expect((await state(players[0], room.room_id)).room.pause_reason).toBe('manual')
    expect(await errCode(host, 'draw_next', { p_room_id: room.room_id, p_request_id: uuid(), p_expected_seq: 1 })).toBe(
      'invalid_state',
    )
    expect(await errCode(host, 'pause_game', { p_room_id: room.room_id })).toBe('invalid_state')
    const r = await rpc<{ status: string; new_winners: number }>(host, 'resume_game', { p_room_id: room.room_id })
    expect(r).toMatchObject({ status: 'running', new_winners: 0 })
    expect(await errCode(host, 'resume_game', { p_room_id: room.room_id })).toBe('invalid_state')

    let seq = 1
    let status = 'running'
    while (status === 'running' && seq < 75) {
      const d = await draw(host, room.room_id, seq)
      seq = d.seq
      status = d.room_status
    }
    expect(status).toBe('paused')
    const s = await state(players[0], room.room_id)
    expect(s.room.pause_reason).toBe('stage_won')
    expect(s.winners.length).toBeGreaterThanOrEqual(1)
    expect(s.winners.length).toBeLessThan(50)
    expect(s.stages[0].status).toBe('active') // quota not full
    // resume keeps the same stage active, no re-awarding
    const r2 = await rpc<{ status: string; new_winners: number }>(host, 'resume_game', { p_room_id: room.room_id })
    expect(r2).toMatchObject({ status: 'running', new_winners: 0 })
    // play to the end: all 5 players eventually win once. Quota 50 is never
    // filled, but since 20261225000100 the stage completes as soon as nobody
    // else can win it (all 5 won, allow_repeat_winner=false) — the game ends at
    // that draw instead of running on to ball 75.
    await playGame(host, room.room_id)
    const end = await verifyAllWinners(room.room_id, players[0])
    expect(end.snap.winners).toHaveLength(5)
    const lastWin = Math.max(...end.snap.winners.map((w) => w.draw_seq))
    expect(end.snap.draws).toHaveLength(lastWin)
    expect(end.snap.stages[0].status).toBe('completed')
    expect(end.snap.room.status).toBe('finished')
    const why = await q<{ action: string; reason: string; seq: number }>(
      `select action, details ->> 'reason' reason, (details ->> 'draw_seq')::int seq from public.audit_log
        where room_id = $1 and action in ('stage_completed', 'game_finished') order by id`,
      [room.room_id],
    )
    expect(why).toEqual([
      { action: 'stage_completed', reason: 'no_eligible_players', seq: lastWin },
      { action: 'game_finished', reason: 'all_stages_completed', seq: lastWin },
    ])
    expect(await errCode(host, 'finish_game', { p_room_id: room.room_id })).toBe('room_finished')
  }, 120_000)

  it('late join (allow_late_join): joiner gets cards and competes from the next evaluation; locked rooms refuse', async () => {
    const host = await signIn()
    const room = await createRoom(
      host,
      config({ allow_late_join: true, stages: [stage({ pattern_key: 'full', winners_quota: 50, allow_repeat_winner: true })] }),
    )
    await joinAll(room.code, users.slice(0, 3))
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    for (let s = 0; s < 10; s++) await draw(host, room.room_id, s)
    const late = (await joinAll(room.code, users.slice(3, 4), 'Atrasado'))[0]
    const snap = await state(late, room.room_id)
    expect(snap.my_cards).toHaveLength(1)
    expect(snap.draws).toHaveLength(10)
    await playGame(host, room.room_id)
    const winners = await q<{ player_id: string; draw_seq: number }>(
      'select player_id, draw_seq from public.winners where room_id = $1',
      [room.room_id],
    )
    expect(winners.map((w) => w.player_id)).toContain(late.playerId)
    expect(await sqlInvalidWinners(room.room_id)).toEqual([])
    expect(snapshotWinnerProblems(await state(late, room.room_id))).toEqual([])

    // locked room (no late join) refuses newcomers once running, but re-entry still works
    const locked = await createRoom(host, config())
    const [p1] = await joinAll(locked.code, users.slice(0, 1))
    await rpc(host, 'start_game', { p_room_id: locked.room_id })
    expect(await errCode(users[5], 'join_room', { p_code: locked.code, p_name: 'Tarde' })).toBe('room_locked')
    const again = await rpc<{ player_id: string }>(p1, 'join_room', { p_code: locked.code, p_name: 'x' })
    expect(again.player_id).toBe(p1.playerId)
    await rpc(host, 'finish_game', { p_room_id: locked.room_id })
    expect(await errCode(users[5], 'join_room', { p_code: locked.code, p_name: 'Tarde' })).toBe('room_finished')
  }, 120_000)
})
