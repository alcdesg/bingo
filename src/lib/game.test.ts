import { describe, expect, it } from 'vitest'
import type { RoomSnapshot, SnapshotStage } from '@/types/contracts'
import { patternMasks } from '@/engine'
import { cardViews, currentStage, nextStage, playerExcludedFromStage, winnerView, winningMaskFor } from './game'

// Cartela de exemplo (row-major, centro 0).
const NUMBERS = [
  4, 17, 33, 46, 62,
  7, 21, 38, 50, 66,
  9, 24, 0, 53, 68,
  12, 26, 41, 57, 71,
  15, 30, 44, 59, 75,
]

function stage(over: Partial<SnapshotStage>): SnapshotStage {
  return {
    id: 's1', position: 1, pattern_key: 'line_h', pattern_name: 'Uma linha', masks: patternMasks('line_h')!,
    prize: 'Panetone', winners_quota: 1, allow_repeat_winner: false, tie_rule: 'all', status: 'active',
    activated_at: null, completed_at: null, ...over,
  }
}

function snap(over: Partial<RoomSnapshot> = {}): RoomSnapshot {
  const draws = [4, 17, 33, 46, 62, 9].map((number, i) => ({ seq: i + 1, number, drawn_at: '' }))
  return {
    version: 10,
    server_time: '',
    room: {
      id: 'r', code: 'ABC234', name: 'Natal', status: 'running', pause_reason: null, version: 10, cards_per_player: 1,
      allow_late_join: false, auto_pause_on_win: true, current_stage_id: 's1', last_draw_seq: 6, last_draw_number: 9,
      created_at: '', started_at: '', finished_at: null,
    },
    me: { user_id: 'u', role: 'player', is_host: false, player_id: 'p1' },
    stages: [stage({}), stage({ id: 's2', position: 2, pattern_key: 'full', masks: [0x1ffffff], status: 'pending' })],
    draws,
    players: [],
    winners: [],
    my_cards: [{ id: 'c1', card_no: 1, player_id: 'p1', numbers: NUMBERS }],
    winner_cards: [],
    total_cards: 1,
    ...over,
  }
}

describe('game derivations', () => {
  it('finds current and next stage', () => {
    const s = snap()
    expect(currentStage(s)?.id).toBe('s1')
    expect(nextStage(s)?.id).toBe('s2')
  })

  it('winning mask = first alternative covered by draws up to draw_seq', () => {
    const s = snap()
    const st = s.stages[0]
    // top row completes at seq 5
    expect(winningMaskFor({ numbers: NUMBERS }, st, s.draws, 5)).toBe(0b11111)
    expect(winningMaskFor({ numbers: NUMBERS }, st, s.draws, 4)).toBe(0)
  })

  it('card view: hint + missing for the active stage', () => {
    const s = snap({ draws: [4, 17, 33].map((number, i) => ({ seq: i + 1, number, drawn_at: '' })) })
    const [v] = cardViews(s, new Set([4, 17, 33]))
    expect(v.hintMask).toBe(0b11111)
    expect(v.missing).toBe(2)
    expect(v.winningMask).toBe(0)
  })

  it('no hint once the game is finished', () => {
    const base = snap()
    const s = { ...base, room: { ...base.room, status: 'finished' as const } }
    const [v] = cardViews(s, new Set([4]))
    expect(v.hintMask).toBe(0)
    expect(v.missing).toBeNull()
  })

  it('card view: winning mask for the current stage winner; no hint when the stage is completed', () => {
    const w = {
      id: 'w1', stage_id: 's1', player_id: 'p1', player_name: 'Ana', card_id: 'c1', card_no: 1, draw_seq: 5,
      tie_size: 1, selection: 'auto' as const, created_at: '',
    }
    const s = snap({
      winners: [w],
      stages: [stage({ status: 'completed' }), stage({ id: 's2', position: 2, status: 'pending' })],
      room: { ...snap().room, status: 'paused', pause_reason: 'stage_won' },
    })
    const [v] = cardViews(s, new Set(s.draws.map((d) => d.number)))
    expect(v.winningMask).toBe(0b11111)
    expect(v.hintMask).toBe(0)
    expect(winnerView(s, w).winningMask).toBe(0b11111)
  })

  it('excludes previous winners when the stage does not allow repeats', () => {
    const w = {
      id: 'w1', stage_id: 's1', player_id: 'p1', player_name: 'Ana', card_id: 'c1', card_no: 1, draw_seq: 5,
      tie_size: 1, selection: 'auto' as const, created_at: '',
    }
    const s = snap({ winners: [w] })
    expect(playerExcludedFromStage(s, 'p1', stage({ id: 's2', allow_repeat_winner: false }))).toBe(true)
    expect(playerExcludedFromStage(s, 'p1', stage({ id: 's2', allow_repeat_winner: true }))).toBe(false)
  })
})

describe('bannerWinners', () => {
  const w = (id: string, draw_seq: number) => ({
    id, stage_id: 's1', player_id: id, player_name: id, card_id: 'c', card_no: 1, draw_seq, tie_size: 1,
    selection: 'auto' as const, created_at: '',
  })
  it('announces the winners of the last draw when paused by a win', async () => {
    const { bannerWinners } = await import('./game')
    const base = snap()
    const s = { ...base, winners: [w('a', 3), w('b', 6)], room: { ...base.room, status: 'paused' as const, pause_reason: 'stage_won' as const } }
    expect(bannerWinners(s).map((x) => x.id)).toEqual(['b'])
    expect(bannerWinners({ ...s, room: { ...s.room, status: 'running', pause_reason: null } })).toEqual([])
  })
})
