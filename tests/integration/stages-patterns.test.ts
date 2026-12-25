/**
 * Fase C (25/12) — Agente 05 (QA). Migration 20261225000100_marking_stage_fix.sql.
 *
 * A. Pattern correctness per stage: each pattern awards ONLY its own pattern, at
 *    the exact draw that completes it, and never while its stage is not active.
 *    (Field report: "selecionei cartela inteira, mas acho que as quinas pontuaram".)
 * B. Stuck-stage fix: the 7FZA5T scenario (preset "Natal (padrão)", 2 players,
 *    auto-pause off — stage 1 quota 3 never filled and the game stayed in stage 1
 *    until ball 75) and its edge cases (quota > players, removed player, late
 *    joiner, repeat-winner restriction lifted, 0-winner stage never exhausted,
 *    tie 'random', audit reasons).
 *
 * All game actions are RPCs by real anonymous users; SQL is used only to read.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CATALOG_PATTERN_KEYS, maskFromCells, markedMask, matches, PATTERNS } from '../../src/engine'
import { PRESETS } from '../../src/lib/config'
import type { PatternKey, StageConfig } from '../../src/types/contracts'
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
  firstMatchSeq,
  joinAll,
  playGame,
  q,
  rpc,
  signIn,
  signInMany,
  simulateRoom,
  simulationMismatches,
  snapshotWinnerProblems,
  sqlInvalidWinners,
  stage,
  stageTimelineProblems,
  state,
  type User,
  uuid,
} from './helpers'

let users: User[] = []

beforeAll(async () => {
  await assertStackUp()
  users = await signInMany(12)
})

afterAll(async () => {
  await cleanupClients()
  await closeDb()
})

interface WinnerRow {
  id: string
  stage_id: string
  player_id: string
  card_id: string
  draw_seq: number
  selection: string
}
const winnersOf = (roomId: string) =>
  q<WinnerRow>('select id, stage_id, player_id, card_id, draw_seq, selection from public.winners where room_id = $1 order by draw_seq, id', [roomId])

const completedReasons = async (roomId: string) =>
  (
    await q<{ position: number; reason: string; seq: number }>(
      `select (details ->> 'position')::int position, details ->> 'reason' reason, (details ->> 'draw_seq')::int seq
         from public.audit_log where room_id = $1 and action = 'stage_completed' order by id`,
      [roomId],
    )
  ).map((r) => ({ position: r.position, reason: r.reason, seq: r.seq }))

const gameFinished = async (roomId: string) =>
  q<{ reason: string; seq: number }>(
    `select details ->> 'reason' reason, (details ->> 'draw_seq')::int seq from public.audit_log
      where room_id = $1 and action = 'game_finished'`,
    [roomId],
  )

/** Strongest generic verification of a finished automatic room (no late joins). */
async function verifyRoom(roomId: string, viewer: User) {
  expect(await sqlInvalidWinners(roomId), 'winner cards that do not satisfy their stage').toEqual([])
  expect(await stageTimelineProblems(roomId), 'stage timeline').toEqual([])
  expect(await simulationMismatches(roomId, await simulateRoom(roomId)), 'independent re-simulation').toEqual([])
  const snap = await state(viewer, roomId)
  expect(snapshotWinnerProblems(snap), 'client-side re-check from snapshot').toEqual([])
  return snap
}

const CUSTOM_MASK = maskFromCells([2, 7, 11, 12, 13, 17, 22]) // a "+" through the free cell

describe('A. pattern correctness', () => {
  it('A1 preset "Só cartela cheia": cards with the 4 corners / a line / the X complete never win; only full cards win, at the exact ball', async () => {
    const preset = PRESETS.find((p) => p.id === 'cheia')!
    const stages = preset.stages()
    expect(stages.map((s) => s.pattern_key)).toEqual(['full'])
    const host = await signIn()
    const room = await createRoom(host, config({ cards_per_player: 6, auto_pause_on_win: true, stages }))
    const players = await joinAll(room.code, users.slice(0, 8))
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    const cards = await dbCards(room.room_id)
    expect(cards).toHaveLength(48)
    const full = PATTERNS.full.masks
    const others: PatternKey[] = ['four_corners', 'line_h', 'line_any', 'letter_x', 'diag_main', 'letter_l']
    const firstOther: Record<string, number | null> = Object.fromEntries(others.map((k) => [k, null]))
    let drawsWithCornersButNoWinner = 0
    let seq = 0
    let finishedAt = 0
    for (;;) {
      const d = await draw(host, room.room_id, seq)
      seq = d.seq
      const drawn = await dbDraws(room.room_id)
      const w = await winnersOf(room.room_id)
      const fullCards = cards.filter((c) => matches(markedMask(c.numbers, drawn), full))
      for (const k of others) {
        if (firstOther[k] === null && cards.some((c) => matches(markedMask(c.numbers, drawn), PATTERNS[k].masks))) firstOther[k] = seq
      }
      if (fullCards.length === 0) {
        expect(w, `winner recorded at seq ${seq} with no full card`).toEqual([])
        expect(d.room_status).toBe('running')
        if (cards.some((c) => matches(markedMask(c.numbers, drawn), PATTERNS.four_corners.masks))) drawsWithCornersButNoWinner++
        continue
      }
      // the first ball that fills some card: exactly the owners of full cards win (tie 'all'), at this seq
      const expectedPlayers = [...new Set(fullCards.map((c) => c.player_id))].sort()
      expect(w.map((x) => x.player_id).sort()).toEqual(expectedPlayers)
      expect(w.every((x) => x.draw_seq === seq)).toBe(true)
      for (const x of w) {
        const lowest = fullCards.filter((c) => c.player_id === x.player_id).sort((a, b) => a.card_no - b.card_no)[0]
        expect(x.card_id).toBe(lowest.id)
      }
      expect(d.room_status).toBe('finished') // only stage done → game over even with auto-pause
      finishedAt = seq
      break
    }
    for (const k of others) expect(firstOther[k], `${k} never completed before the full card`).not.toBeNull()
    for (const k of others) expect(firstOther[k]!).toBeLessThan(finishedAt)
    expect(drawsWithCornersButNoWinner).toBeGreaterThan(10)
    console.info(
      `[A1] 48 cards: 4 corners first complete at ball ${firstOther.four_corners}, line ${firstOther.line_h}, X ${firstOther.letter_x}; ` +
        `${drawsWithCornersButNoWinner} draws with corners complete and no prize; first full card (winner) at ball ${finishedAt}`,
    )
    await verifyRoom(room.room_id, players[0])
    expect(await completedReasons(room.room_id)).toEqual([{ position: 1, reason: 'quota_reached', seq: finishedAt }])
  }, 120_000)

  it('A2 one room per pattern (11 catalog + custom): each player wins exactly when (and only when) THAT pattern completes on one of their cards', async () => {
    const keys: PatternKey[] = [...CATALOG_PATTERN_KEYS, 'custom']
    const hosts = await signInMany(keys.length)
    const ps = users.slice(0, 6)
    const rooms = await Promise.all(
      keys.map((k, i) =>
        createRoom(
          hosts[i],
          config({
            cards_per_player: 3,
            stages: [
              stage({
                pattern_key: k,
                custom_mask: k === 'custom' ? CUSTOM_MASK : null,
                winners_quota: 50,
                allow_repeat_winner: false,
                tie_rule: 'all',
              }),
            ],
          }),
          `Padrão ${k}`,
        ),
      ),
    )
    const joined = await Promise.all(rooms.map((r) => joinAll(r.code, ps)))
    await Promise.all(rooms.map((r) => rpc(r.host, 'start_game', { p_room_id: r.room_id })))
    await Promise.all(rooms.map((r) => playGame(r.host, r.room_id)))

    const summary: string[] = []
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]
      const r = rooms[i]
      const masks = k === 'custom' ? [CUSTOM_MASK] : [...PATTERNS[k].masks]
      const st = await q<{ masks: number[] }>('select masks from public.stages where room_id = $1', [r.room_id])
      expect(st[0].masks, `${k}: DB masks = catalog masks`).toEqual(masks)
      const drawn = await dbDraws(r.room_id)
      const cards = await dbCards(r.room_id)
      const w = await winnersOf(r.room_id)
      expect(w, `${k}: one prize per player`).toHaveLength(ps.length)
      let otherPatternEarlier = 0
      for (const p of joined[i]) {
        const mine = cards.filter((c) => c.player_id === p.playerId)
        const firsts = mine.map((c) => firstMatchSeq(c.numbers, masks, drawn) ?? Infinity)
        const expectedSeq = Math.min(...firsts)
        const expectedCard = mine.filter((_, j) => firsts[j] === expectedSeq).sort((a, b) => a.card_no - b.card_no)[0]
        const mw = w.filter((x) => x.player_id === p.playerId)
        expect(mw, `${k}: player ${p.playerId}`).toHaveLength(1)
        expect(mw[0].draw_seq, `${k}: win seq`).toBe(expectedSeq)
        expect(mw[0].card_id, `${k}: lowest card_no that completed`).toBe(expectedCard.id)
        // (ii) satisfied at draw_seq, NOT at draw_seq - 1
        const c = cards.find((x) => x.id === mw[0].card_id)!
        expect(matches(markedMask(c.numbers, drawn.slice(0, mw[0].draw_seq)), masks)).toBe(true)
        expect(matches(markedMask(c.numbers, drawn.slice(0, mw[0].draw_seq - 1)), masks)).toBe(false)
        // evidence that OTHER patterns completed earlier on this player's cards without a prize
        for (const other of CATALOG_PATTERN_KEYS) {
          if (other === k) continue
          const s2 = Math.min(...mine.map((x) => firstMatchSeq(x.numbers, PATTERNS[other].masks, drawn) ?? Infinity))
          if (s2 < expectedSeq) otherPatternEarlier++
        }
      }
      const last = Math.max(...w.map((x) => x.draw_seq))
      expect(drawn, `${k}: game ends at the draw of the last possible winner`).toHaveLength(last)
      expect(await completedReasons(r.room_id)).toEqual([{ position: 1, reason: 'no_eligible_players', seq: last }])
      expect(await gameFinished(r.room_id)).toEqual([{ reason: 'all_stages_completed', seq: last }])
      await verifyRoom(r.room_id, joined[i][0])
      summary.push(`${k}: wins@${w.map((x) => x.draw_seq).join('/')} (${otherPatternEarlier} other-pattern completions earlier, no prize)`)
    }
    console.info(`[A2]\n  ${summary.join('\n  ')}`)
  }, 180_000)

  it('A3 mixed multi-stage games (all patterns, auto-pause on/off, repeat on/off, tie all/random): no winner outside its active stage, re-simulation identical', async () => {
    const pool: PatternKey[] = [...CATALOG_PATTERN_KEYS, 'custom']
    const cfgs = Array.from({ length: 12 }, (_, i) => {
      const n = 2 + (i % 4)
      const stages: StageConfig[] = Array.from({ length: n }, (_, j) => {
        const k = pool[(i * 3 + j * 5) % pool.length]
        return stage({
          pattern_key: k,
          custom_mask: k === 'custom' ? CUSTOM_MASK : null,
          winners_quota: 1 + ((i + j) % 4),
          allow_repeat_winner: (i + j) % 2 === 0,
          tie_rule: (i + j) % 3 === 0 ? 'random' : 'all',
        })
      })
      return config({ cards_per_player: 1 + (i % 3), auto_pause_on_win: i % 2 === 0, stages })
    })
    const hosts = await signInMany(cfgs.length)
    const rooms = await Promise.all(cfgs.map((c, i) => createRoom(hosts[i], c, `Misto ${i + 1}`)))
    const joined = await Promise.all(rooms.map((r, i) => joinAll(r.code, users.slice(0, 2 + (i % 6)))))
    await Promise.all(rooms.map((r) => rpc(r.host, 'start_game', { p_room_id: r.room_id })))
    await Promise.all(rooms.map((r) => playGame(r.host, r.room_id)))
    let wins = 0
    let randomTies = 0
    const ends: string[] = []
    for (let i = 0; i < rooms.length; i++) {
      const snap = await verifyRoom(rooms[i].room_id, joined[i][0])
      expect(snap.room.status).toBe('finished')
      wins += snap.winners.length
      randomTies += snap.winners.filter((w) => w.selection === 'tie_random').length
      const allDone = snap.stages.every((s) => s.status === 'completed')
      const fin = await gameFinished(rooms[i].room_id)
      expect(fin).toHaveLength(1)
      expect(fin[0].reason).toBe(allDone ? 'all_stages_completed' : 'no_numbers_left')
      ends.push(`${snap.draws.length}${allDone ? '' : '*'}`)
    }
    console.info(`[A3] 12 games, ${wins} winners (${randomTies} by random tie-break); draws per game: ${ends.join(' ')} (* = ended at ball 75 with stages left)`)
  }, 180_000)
})

describe('B. stages that can no longer be won (7FZA5T fix)', () => {
  const natal = () => {
    const p = PRESETS.find((x) => x.id === 'natal')!
    const s = p.stages()
    // the exact production configuration of room 7FZA5T
    expect(s.map((x) => [x.pattern_key, x.winners_quota, x.allow_repeat_winner])).toEqual([
      ['line_h', 3, false],
      ['four_corners', 1, false],
      ['letter_x', 1, false],
      ['full', 1, true],
    ])
    return s
  }

  async function natalGames(autoPause: boolean, games: number) {
    const hosts = await signInMany(games)
    const rooms = await Promise.all(
      hosts.map((h, i) => createRoom(h, config({ cards_per_player: 1, auto_pause_on_win: autoPause, stages: natal() }), `7FZA5T replay ${i + 1}`)),
    )
    const joined = await Promise.all(rooms.map((r, i) => joinAll(r.code, users.slice((i * 2) % 12, ((i * 2) % 12) + 2))))
    await Promise.all(rooms.map((r) => rpc(r.host, 'start_game', { p_room_id: r.room_id })))
    await Promise.all(rooms.map((r) => playGame(r.host, r.room_id)))
    const finishes: number[] = []
    const perStage: string[] = []
    for (let i = 0; i < rooms.length; i++) {
      const r = rooms[i]
      const snap = await verifyRoom(r.room_id, joined[i][0])
      expect(snap.room.status).toBe('finished')
      expect(snap.stages.map((s) => s.status)).toEqual(['completed', 'completed', 'completed', 'completed'])
      const byStage = snap.stages.map((s) => snap.winners.filter((w) => w.stage_id === s.id))
      // stage 1: quota 3 with 2 players → both win, then it closes by exhaustion
      expect(byStage[0]).toHaveLength(2)
      const reasons = await completedReasons(r.room_id)
      expect(reasons.map((x) => [x.position, x.reason])).toEqual([
        [1, 'no_eligible_players'],
        [2, 'quota_reached'],
        [3, 'quota_reached'],
        [4, 'quota_reached'],
      ])
      // stages 2 and 3 do not accept repeat winners, but both players already won → restriction lifted
      for (const s of [1, 2]) {
        expect(byStage[s].length).toBeGreaterThanOrEqual(1)
        expect(byStage[s].every((w) => byStage[0].some((x) => x.player_id === w.player_id))).toBe(true)
      }
      expect(byStage[3].length).toBeGreaterThanOrEqual(1)
      const last = snap.draws.length
      expect(reasons[3].seq).toBe(last)
      expect(await gameFinished(r.room_id)).toEqual([{ reason: 'all_stages_completed', seq: last }])
      expect(await errCode(r.host, 'draw_next', { p_room_id: r.room_id, p_request_id: uuid(), p_expected_seq: last })).toBe(
        'room_finished',
      )
      if (autoPause) {
        const pauses = await q<{ n: number }>(`select count(*)::int n from public.audit_log where room_id = $1 and action = 'auto_paused'`, [r.room_id])
        const resumes = await q<{ n: number }>(`select count(*)::int n from public.audit_log where room_id = $1 and action = 'game_resumed'`, [r.room_id])
        expect(pauses[0].n).toBeGreaterThanOrEqual(3) // ≥1 per stage 1..3 (the last stage finishes instead)
        expect(resumes[0].n).toBe(pauses[0].n)
      }
      finishes.push(last)
      perStage.push(reasons.map((x) => x.seq).join('→'))
    }
    return { finishes, perStage }
  }

  it('B1 7FZA5T replay (preset Natal, 2 players, auto-pause OFF) × 8: all 4 stages played in order, game finishes when the last stage completes', async () => {
    const { finishes, perStage } = await natalGames(false, 8)
    console.info(`[B1] stage completion seqs per game: ${perStage.join(' | ')}; finished at ${finishes.join(', ')}`)
  }, 180_000)

  it('B2 same with auto-pause ON (resume flow) × 6', async () => {
    const { finishes, perStage } = await natalGames(true, 6)
    console.info(`[B2] stage completion seqs per game: ${perStage.join(' | ')}; finished at ${finishes.join(', ')}`)
  }, 180_000)

  it("B3 quota > players with tie 'random': stage closes by exhaustion, never by a random draw; next stage starts at once", async () => {
    const host = await signIn()
    const room = await createRoom(
      host,
      config({
        cards_per_player: 2,
        stages: [
          stage({ pattern_key: 'line_h', winners_quota: 5, tie_rule: 'random' }),
          stage({ pattern_key: 'full', winners_quota: 1, tie_rule: 'random', allow_repeat_winner: true }),
        ],
      }),
    )
    const ps = await joinAll(room.code, users.slice(0, 3))
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    await playGame(host, room.room_id)
    const snap = await verifyRoom(room.room_id, ps[0])
    const s1 = snap.winners.filter((w) => w.stage_id === snap.stages[0].id)
    expect(s1).toHaveLength(3)
    expect(s1.every((w) => w.selection === 'auto')).toBe(true)
    const reasons = await completedReasons(room.room_id)
    expect(reasons[0]).toMatchObject({ position: 1, reason: 'no_eligible_players', seq: Math.max(...s1.map((w) => w.draw_seq)) })
    const act2 = await q<{ seq: number }>(
      `select (details ->> 'draw_seq')::int seq from public.audit_log where room_id = $1 and action = 'stage_activated'`,
      [room.room_id],
    )
    expect(act2).toEqual([{ seq: reasons[0].seq }])
    expect(snap.room.status).toBe('finished')
  }, 60_000)

  it("B4 random tie on exhaustion boundary: more candidates than slots → exactly 'slots' winners by tie_random, audit lists all candidates", async () => {
    // Stage 1 'full' finishes late; stage 2 (line_h quota 2, random) is then
    // activated with many balls out → nearly every player is a candidate at once.
    for (let attempt = 0; attempt < 3; attempt++) {
      const host = await signIn()
      const room = await createRoom(
        host,
        config({
          stages: [
            stage({ pattern_key: 'full', winners_quota: 1, allow_repeat_winner: true }),
            stage({ pattern_key: 'line_h', winners_quota: 2, tie_rule: 'random', allow_repeat_winner: true }),
          ],
        }),
      )
      const ps = await joinAll(room.code, users.slice(0, 6))
      await rpc(host, 'start_game', { p_room_id: room.room_id })
      await playGame(host, room.room_id)
      const snap = await verifyRoom(room.room_id, ps[0])
      const s2 = snap.winners.filter((w) => w.stage_id === snap.stages[1].id)
      expect(s2).toHaveLength(2)
      if (!s2.some((w) => w.selection === 'tie_random')) continue
      const tie = await q<{ details: { slots: number; candidates: unknown[]; selected: unknown[] } }>(
        `select details from public.audit_log where room_id = $1 and action = 'tie_break'`,
        [room.room_id],
      )
      expect(tie).toHaveLength(1)
      expect(tie[0].details.slots).toBe(2)
      expect(tie[0].details.selected).toHaveLength(2)
      expect(tie[0].details.candidates.length).toBeGreaterThan(2)
      expect((await completedReasons(room.room_id)).map((x) => x.reason)).toEqual(['quota_reached', 'quota_reached'])
      console.info(`[B4] tie_random: ${tie[0].details.candidates.length} candidates for 2 slots (attempt ${attempt + 1})`)
      return
    }
    throw new Error('no random tie produced in 3 attempts')
  }, 120_000)

  it('B5 removed player (lobby) does not count as eligible; removing during the game is refused', async () => {
    const host = await signIn()
    const room = await createRoom(
      host,
      config({ stages: [stage({ pattern_key: 'line_h', winners_quota: 3 }), stage({ pattern_key: 'full', allow_repeat_winner: true })] }),
    )
    const ps = await joinAll(room.code, users.slice(0, 3))
    await rpc(host, 'remove_player', { p_room_id: room.room_id, p_player_id: ps[2].playerId })
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    expect(await errCode(host, 'remove_player', { p_room_id: room.room_id, p_player_id: ps[1].playerId })).toBe('invalid_state')
    await playGame(host, room.room_id)
    const snap = await verifyRoom(room.room_id, ps[0])
    const s1 = snap.winners.filter((w) => w.stage_id === snap.stages[0].id)
    expect(s1.map((w) => w.player_id).sort()).toEqual([ps[0].playerId, ps[1].playerId].sort())
    expect((await completedReasons(room.room_id))[0].reason).toBe('no_eligible_players')
    expect(snap.winners.some((w) => w.player_id === ps[2].playerId)).toBe(false)
  }, 60_000)

  it('B6 late joiner keeps an unfinished stage open; joining after a stage closed brings back the repeat-winner restriction for the next stage', async () => {
    const stages = [
      stage({ pattern_key: 'line_h', winners_quota: 3, allow_repeat_winner: false }),
      stage({ pattern_key: 'four_corners', winners_quota: 1, allow_repeat_winner: false }),
      stage({ pattern_key: 'full', winners_quota: 1, allow_repeat_winner: true }),
    ]
    // (a) C joins while stage 1 has 1 of 3 winners → stage 1 needs A, B and C
    let done = false
    for (let attempt = 0; attempt < 6 && !done; attempt++) {
      const host = await signIn()
      const room = await createRoom(host, config({ allow_late_join: true, auto_pause_on_win: true, stages }))
      const [a, b] = await joinAll(room.code, users.slice(0, 2))
      await rpc(host, 'start_game', { p_room_id: room.room_id })
      await playGame(host, room.room_id, { resume: false }) // until the first auto-pause
      const s = await state(host, room.room_id)
      if (s.room.status !== 'paused' || s.winners.length !== 1) continue // both won on the same ball: retry
      const [c] = await joinAll(room.code, [users[2]], 'Atrasado')
      await playGame(host, room.room_id)
      const end = await state(host, room.room_id)
      const s1 = end.winners.filter((w) => w.stage_id === end.stages[0].id)
      expect(s1.map((w) => w.player_id).sort()).toEqual([a.playerId, b.playerId, c.playerId].sort())
      expect((await completedReasons(room.room_id))[0].reason).toBe('quota_reached')
      expect(await stageTimelineProblems(room.room_id)).toEqual([])
      expect(await sqlInvalidWinners(room.room_id)).toEqual([])
      expect(end.room.status).toBe('finished')
      done = true
    }
    expect(done, 'could not get a single first winner in 6 attempts').toBe(true)

    // (b) A and B close stage 1 (exhaustion), C joins during the auto-pause → for
    //     stage 2 (no repeat winners) not everybody has won any more, so ONLY C can win it.
    done = false
    for (let attempt = 0; attempt < 6 && !done; attempt++) {
      const host = await signIn()
      const room = await createRoom(host, config({ allow_late_join: true, auto_pause_on_win: true, stages }))
      const [a, b] = await joinAll(room.code, users.slice(3, 5))
      await rpc(host, 'start_game', { p_room_id: room.room_id })
      let s = await state(host, room.room_id)
      while (s.stages[0].status !== 'completed') {
        await playGame(host, room.room_id, { resume: false, maxDraws: 75 })
        s = await state(host, room.room_id)
        if (s.stages[0].status !== 'completed') await rpc(host, 'resume_game', { p_room_id: room.room_id })
      }
      expect(s.room).toMatchObject({ status: 'paused', pause_reason: 'stage_won' })
      expect(s.stages[1].status).toBe('pending')
      const [c] = await joinAll(room.code, [users[5]], 'Atrasado')
      await playGame(host, room.room_id)
      const end = await state(host, room.room_id)
      const s2 = end.winners.filter((w) => w.stage_id === end.stages[1].id)
      expect(s2.map((w) => w.player_id)).toEqual([c.playerId])
      // and A or B really had the corners before C (otherwise the case proves nothing)
      const drawn = await dbDraws(room.room_id)
      const cards = await dbCards(room.room_id)
      const cornersAt = (pid: string) => firstMatchSeq(cards.find((x) => x.player_id === pid)!.numbers, PATTERNS.four_corners.masks, drawn) ?? 99
      expect(await stageTimelineProblems(room.room_id)).toEqual([])
      if (Math.min(cornersAt(a.playerId), cornersAt(b.playerId)) < s2[0].draw_seq) {
        console.info(
          `[B6] late joiner C: A/B had corners at ${cornersAt(a.playerId)}/${cornersAt(b.playerId)} but stage 2 went to C at ${s2[0].draw_seq} (restriction re-applied)`,
        )
        done = true
      }
    }
    expect(done, 'A/B never had corners before C in 6 attempts').toBe(true)
  }, 180_000)

  it('B7 a stage with 0 winners is never closed by exhaustion (room with no players runs to ball 75)', async () => {
    const host = await signIn()
    const room = await createRoom(host, config({ stages: [stage({ pattern_key: 'line_h', winners_quota: 3 }), stage({ pattern_key: 'full' })] }))
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    const res = await playGame(host, room.room_id)
    expect(res).toHaveLength(75)
    const s = await state(host, room.room_id)
    expect(s.stages.map((x) => x.status)).toEqual(['active', 'pending'])
    expect(await completedReasons(room.room_id)).toEqual([])
    expect(await gameFinished(room.room_id)).toEqual([{ reason: 'no_numbers_left', seq: 75 }])
  }, 60_000)

  it('B8 repeat-winner rule: A won stage 1; B wins stage 2 (quota 3, no repeats) → stage 2 closes, A is NOT re-admitted (documents current rule)', async () => {
    // 2 players; stage 1 quota 1. Stage 2 quota 3, no repeat winners: only the
    // stage-1 loser can win it, then nobody is left → closes with 1 winner.
    const host = await signIn()
    const room = await createRoom(
      host,
      config({
        stages: [
          stage({ pattern_key: 'line_h', winners_quota: 1, tie_rule: 'random' }),
          stage({ pattern_key: 'line_v', winners_quota: 3, allow_repeat_winner: false }),
          stage({ pattern_key: 'full', allow_repeat_winner: true }),
        ],
      }),
    )
    const ps = await joinAll(room.code, users.slice(0, 2))
    await rpc(host, 'start_game', { p_room_id: room.room_id })
    await playGame(host, room.room_id)
    const snap = await verifyRoom(room.room_id, ps[0])
    const [w1, w2] = [0, 1].map((i) => snap.winners.filter((w) => w.stage_id === snap.stages[i].id))
    expect(w1).toHaveLength(1)
    expect(w2).toHaveLength(1)
    expect(w2[0].player_id).not.toBe(w1[0].player_id)
    expect((await completedReasons(room.room_id))[1]).toMatchObject({ position: 2, reason: 'no_eligible_players' })
  }, 60_000)
})
