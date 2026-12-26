import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ThemeKey } from '@/types/contracts'
import { contrastRatio, deltaE } from './color'
import { themeCss, themeVars } from './css'
import {
  DEFAULT_THEME,
  SHARED_COLORS,
  THEME_KEYS,
  THEMES,
  finishTitle,
  getTheme,
  isDefaultRoomName,
  resolveTheme,
  thanksLine,
} from './themes'

const DB_KEYS: ThemeKey[] = ['classico', 'natal', 'ano_novo', 'pascoa', 'festa_junina', 'verao', 'inverno', 'aniversario']

/** Pares texto/fundo usados pelos componentes (src/components/**) e o mínimo WCAG AA. */
function pairs(k: ThemeKey): { name: string; fg: string; bg: string; min: number }[] {
  const p = THEMES[k].palette
  const W = SHARED_COLORS.onColor
  const AA = 4.5
  const UI = 3
  return [
    { name: 'foreground/background', fg: p.foreground, bg: p.background, min: AA },
    { name: 'foreground/card', fg: p.foreground, bg: p.card, min: AA },
    { name: 'foreground/muted', fg: p.foreground, bg: p.muted, min: AA },
    { name: 'foreground/secondary', fg: p.foreground, bg: p.secondary, min: AA },
    { name: 'muted-foreground/background', fg: p.mutedForeground, bg: p.background, min: AA },
    { name: 'muted-foreground/card', fg: p.mutedForeground, bg: p.card, min: AA },
    { name: 'muted-foreground/muted', fg: p.mutedForeground, bg: p.muted, min: AA },
    { name: 'primary-foreground/primary', fg: W, bg: p.primary, min: AA },
    { name: 'primary/background (links, prêmio)', fg: p.primary, bg: p.background, min: AA },
    { name: 'primary/card', fg: p.primary, bg: p.card, min: AA },
    { name: 'primary/gold-soft (banner)', fg: p.primary, bg: p.goldSoft, min: AA },
    { name: 'festive-foreground/festive', fg: W, bg: p.festive, min: AA },
    { name: 'festive/background', fg: p.festive, bg: p.background, min: AA },
    { name: 'festive/card', fg: p.festive, bg: p.card, min: AA },
    { name: 'festive/gold-soft (BINGO!)', fg: p.festive, bg: p.goldSoft, min: AA },
    { name: 'gold-foreground/gold', fg: p.goldForeground, bg: p.gold, min: AA },
    { name: 'gold-foreground/gold-soft', fg: p.goldForeground, bg: p.goldSoft, min: AA },
    { name: 'accent-foreground/accent', fg: p.accentForeground, bg: p.accent, min: AA },
    { name: 'warning/gold-soft (LIVRE)', fg: SHARED_COLORS.warning, bg: p.goldSoft, min: AA },
    { name: 'warning/card', fg: SHARED_COLORS.warning, bg: p.card, min: AA },
    { name: 'destructive/background', fg: SHARED_COLORS.destructive, bg: p.background, min: AA },
    { name: 'destructive/card', fg: SHARED_COLORS.destructive, bg: p.card, min: AA },
    { name: 'success/background', fg: SHARED_COLORS.success, bg: p.background, min: AA },
    { name: 'white/success', fg: W, bg: SHARED_COLORS.success, min: AA },
    { name: 'white/warning', fg: W, bg: SHARED_COLORS.warning, min: AA },
    { name: 'white/destructive', fg: W, bg: SHARED_COLORS.destructive, min: AA },
    { name: 'ring/background (foco)', fg: p.ring, bg: p.background, min: UI },
    { name: 'ring/card (foco)', fg: p.ring, bg: p.card, min: UI },
    ...p.columns.map((c, i) => ({ name: `white/col-${'bingo'[i]}`, fg: W, bg: c, min: AA })),
  ]
}

describe('theme registry', () => {
  it('has exactly the DB theme keys, classico first and default', () => {
    expect([...THEME_KEYS].sort()).toEqual([...DB_KEYS].sort())
    expect(THEME_KEYS[0]).toBe('classico')
    expect(DEFAULT_THEME).toBe('classico')
    for (const k of THEME_KEYS) expect(THEMES[k].key).toBe(k)
  })

  it('pt-BR labels', () => {
    expect(THEME_KEYS.map((k) => THEMES[k].label)).toEqual([
      'Clássico',
      'Natal',
      'Ano Novo',
      'Páscoa',
      'Festa Junina',
      'Verão',
      'Inverno',
      'Aniversário',
    ])
  })

  it('resolveTheme: valid keys pass through; missing/unknown → classico', () => {
    for (const k of DB_KEYS) expect(resolveTheme(k)).toBe(k)
    for (const v of [undefined, null, '', 'halloween', 42, {}, 'NATAL']) expect(resolveTheme(v)).toBe('classico')
    expect(getTheme('nope').key).toBe('classico')
  })

  it('occasion texts: Christmas copy only in the Christmas theme; neutral has no greeting', () => {
    expect(finishTitle('natal')).toBe('Fim de jogo! Feliz Natal!')
    expect(finishTitle('classico')).toBe('Fim de jogo! Obrigado por jogar!')
    expect(finishTitle('pascoa')).toBe('Fim de jogo! Feliz Páscoa!')
    expect(thanksLine('classico', 'Juju')).toBe('Obrigado por jogar, Juju!')
    expect(thanksLine('natal', 'Juju')).toBe('Obrigado por jogar, Juju! Feliz Natal!')
    for (const k of THEME_KEYS) {
      const t = THEMES[k]
      const all = [t.texts.cheer, t.texts.waiting, t.texts.defaultRoomName, t.texts.welcome('X'), t.texts.farewell ?? '', t.description]
      if (k !== 'natal') expect(all.join(' ')).not.toMatch(/Natal|🎄|Panetone/)
      expect(t.texts.welcome('Juju')).toContain('Juju')
    }
    expect(THEMES.classico.decor.emoji).toBe('')
    expect(THEMES.classico.texts.welcome('Juju')).toBe('Você está dentro, Juju!')
  })

  it('default room names: one per theme, recognized as untouched', () => {
    const names = THEME_KEYS.map((k) => THEMES[k].texts.defaultRoomName)
    expect(new Set(names).size).toBe(names.length)
    for (const n of names) expect(isDefaultRoomName(n)).toBe(true)
    expect(isDefaultRoomName('  ')).toBe(true)
    expect(isDefaultRoomName('Bingo da Vó Maria')).toBe(false)
  })
})

describe('contrast (WCAG AA) for every theme', () => {
  for (const k of THEME_KEYS) {
    it(`${k}: every text/background pair meets AA`, () => {
      const failures = pairs(k)
        .map((x) => ({ ...x, ratio: contrastRatio(x.fg, x.bg) }))
        .filter((x) => x.ratio < x.min)
        .map((x) => `${x.name} ${x.fg} on ${x.bg} = ${x.ratio.toFixed(2)} (< ${x.min})`)
      expect(failures).toEqual([])
    })

    it(`${k}: B-I-N-G-O column colors are distinguishable (ΔE ≥ 20 between every pair)`, () => {
      const cols = THEMES[k].palette.columns
      for (let i = 0; i < cols.length; i++)
        for (let j = i + 1; j < cols.length; j++) expect(deltaE(cols[i], cols[j]), `${'BINGO'[i]}×${'BINGO'[j]}`).toBeGreaterThanOrEqual(20)
    })
  }

  it('reports the minimum ratios (documented in docs/ux.md §11)', () => {
    const rows = THEME_KEYS.map((k) => {
      const r = pairs(k).map((x) => contrastRatio(x.fg, x.bg))
      const text = pairs(k).filter((x) => x.min === 4.5).map((x) => contrastRatio(x.fg, x.bg))
      return { k, min: Math.min(...r), minText: Math.min(...text) }
    })
    for (const r of rows) expect(r.minText).toBeGreaterThanOrEqual(4.5)
  })
})

describe('generated CSS', () => {
  it('one block per theme with every token', () => {
    const css = themeCss()
    for (const k of THEME_KEYS) expect(css).toContain(`[data-theme="${k}"]`)
    expect(css).toContain('--col-o: #6d3fa6;')
    expect(Object.keys(themeVars(THEMES.natal))).toContain('--theme-ribbon')
  })

  it('src/index.css :root holds the neutral (classico) palette — no drift', () => {
    const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8')
    const root = /:root\s*\{([\s\S]*?)\n\}/.exec(css)![1]
    const vars = themeVars(THEMES.classico)
    for (const [name, value] of Object.entries(vars)) {
      if (!value.startsWith('#')) continue
      const m = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(root)
      expect(m?.[1]?.toLowerCase(), name).toBe(value)
    }
  })
})
