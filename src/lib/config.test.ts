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
      cards_per_player: 2, allow_late_join: true, auto_pause_on_win: false, manual_marking: false,
      stages: [{ ...stage('line_h', '  Panetone '), custom_mask: 5 }],
    })
    expect(c.stages[0]).toMatchObject({ prize: 'Panetone', custom_mask: null })
  })
})

describe('presets and manual marking', () => {
  it('matchingPreset recognizes each preset and custom stages', async () => {
    const { PRESETS, matchingPreset } = await import('./config')
    for (const p of PRESETS) expect(matchingPreset(p.stages())).toBe(p.id)
    // "Natal" and "Clássico" differ only by the line quota
    const natal = PRESETS.find((p) => p.id === 'natal')!.stages()
    expect(matchingPreset([{ ...natal[0], winners_quota: 1 }, ...natal.slice(1)])).toBe('classico')
    expect(matchingPreset([{ ...natal[0], prize: 'Outro' }, ...natal.slice(1)])).toBeNull()
    expect(matchingPreset(defaultForm().config.stages)).toBe('natal')
  })

  it('room options never make a preset ask for confirmation; only edited custom stages do', async () => {
    const { PRESETS, presetNeedsConfirm } = await import('./config')
    const natal = PRESETS[0].stages()
    expect(presetNeedsConfirm(false, natal)).toBe(false)
    expect(presetNeedsConfirm(true, natal)).toBe(false) // edited, but still equal to a preset: nothing to lose
    expect(presetNeedsConfirm(true, [{ ...natal[0], prize: 'Meu prêmio' }])).toBe(true)
    expect(presetNeedsConfirm(false, [{ ...natal[0], prize: 'Meu prêmio' }])).toBe(false)
  })

  it('manual marking: off by default, always sent, carried from the snapshot', async () => {
    const { formFromSnapshot } = await import('./config')
    expect(defaultForm().config.manual_marking).toBe(false)
    expect(toRpcConfig(defaultForm().config)).toHaveProperty('manual_marking', false)
    expect(toRpcConfig({ ...defaultForm().config, manual_marking: true }).manual_marking).toBe(true)
    const snapshot = {
      room: { name: 'Sala', cards_per_player: 2, allow_late_join: true, auto_pause_on_win: false, manual_marking: true },
      stages: [],
    } as unknown as Parameters<typeof formFromSnapshot>[0]
    expect(formFromSnapshot(snapshot).config).toMatchObject({ manual_marking: true, auto_pause_on_win: false })
  })
})
