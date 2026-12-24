import { describe, expect, it } from 'vitest'
import { defaultForm, hasErrors, stage, toRpcConfig, validateForm } from './config'

describe('room config', () => {
  it('default sequence: lines x3 (no repeat) → corners → X → full (repeat allowed)', () => {
    const f = defaultForm()
    expect(f.config.stages.map((s) => s.pattern_key)).toEqual(['line_h', 'four_corners', 'letter_x', 'full'])
    expect(f.config.stages[0]).toMatchObject({ winners_quota: 3, allow_repeat_winner: false })
    expect(f.config.stages[3]).toMatchObject({ allow_repeat_winner: true })
    expect(hasErrors(validateForm(f))).toBe(false)
  })
  it('requires prize, valid quota and a custom cell', () => {
    const f = defaultForm()
    f.config.stages = [stage('line_h', ' '), stage('full', 'x', 0), { ...stage('custom', 'x'), custom_mask: 4096 }]
    const e = validateForm(f)
    expect(e.stages[0]).toMatch(/prêmio/)
    expect(e.stages[1]).toMatch(/Ganhadores/)
    expect(e.stages[2]).toMatch(/casa/)
  })
  it('normalizes before sending', () => {
    const c = toRpcConfig({
      cards_per_player: 2, allow_late_join: true, auto_pause_on_win: false,
      stages: [{ ...stage('line_h', '  Panetone '), custom_mask: 5 }],
    })
    expect(c.stages[0]).toMatchObject({ prize: 'Panetone', custom_mask: null })
  })
})
