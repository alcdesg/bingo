import { describe, expect, it } from 'vitest'
import type { PatternKey } from '@/types/contracts'
import { CATALOG_PATTERN_KEYS, PATTERN_KEYS, PATTERNS, isPatternKey, patternDefaultName, patternMasks, stageMasks } from './patterns'
import { popcount } from './mask'

/** Parses a 5x5 picture ('X' = cell in pattern, '.' = not) into a mask. */
function grid(picture: string): number {
  const chars = picture.replace(/\s+/g, '')
  if (chars.length !== 25 || /[^X.]/.test(chars)) throw new Error(`bad grid: ${picture}`)
  let m = 0
  for (let i = 0; i < 25; i++) if (chars[i] === 'X') m |= 1 << i
  return m
}

const ROW = [
  grid('XXXXX ..... ..... ..... .....'),
  grid('..... XXXXX ..... ..... .....'),
  grid('..... ..... XXXXX ..... .....'),
  grid('..... ..... ..... XXXXX .....'),
  grid('..... ..... ..... ..... XXXXX'),
]
const COL = [
  grid('X.... X.... X.... X.... X....'),
  grid('.X... .X... .X... .X... .X...'),
  grid('..X.. ..X.. ..X.. ..X.. ..X..'),
  grid('...X. ...X. ...X. ...X. ...X.'),
  grid('....X ....X ....X ....X ....X'),
]
const DIAG_MAIN = grid('X.... .X... ..X.. ...X. ....X')
const DIAG_ANTI = grid('....X ...X. ..X.. .X... X....')

/** Hand-checked expectations (pictures), in catalog order of alternatives. */
const EXPECTED: Record<Exclude<PatternKey, 'custom'>, number[]> = {
  line_h: ROW,
  two_lines_h: [
    grid('XXXXX XXXXX ..... ..... .....'),
    grid('XXXXX ..... XXXXX ..... .....'),
    grid('XXXXX ..... ..... XXXXX .....'),
    grid('XXXXX ..... ..... ..... XXXXX'),
    grid('..... XXXXX XXXXX ..... .....'),
    grid('..... XXXXX ..... XXXXX .....'),
    grid('..... XXXXX ..... ..... XXXXX'),
    grid('..... ..... XXXXX XXXXX .....'),
    grid('..... ..... XXXXX ..... XXXXX'),
    grid('..... ..... ..... XXXXX XXXXX'),
  ],
  line_v: COL,
  line_any: [...ROW, ...COL, DIAG_MAIN, DIAG_ANTI],
  four_corners: [grid('X...X ..... ..... ..... X...X')],
  diag_main: [DIAG_MAIN],
  diag_anti: [DIAG_ANTI],
  letter_x: [grid('X...X .X.X. ..X.. .X.X. X...X')],
  letter_t: [grid('XXXXX ..X.. ..X.. ..X.. ..X..')],
  letter_l: [grid('X.... X.... X.... X.... XXXXX')],
  full: [grid('XXXXX XXXXX XXXXX XXXXX XXXXX')],
}

/** Numbers a card needs for each alternative (the free centre is not a number). */
const NUMBERS_NEEDED: Record<Exclude<PatternKey, 'custom'>, number[]> = {
  line_h: [5, 5, 4, 5, 5],
  two_lines_h: [10, 9, 10, 10, 9, 10, 10, 9, 9, 10],
  line_v: [5, 5, 4, 5, 5],
  line_any: [5, 5, 4, 5, 5, 5, 5, 4, 5, 5, 4, 4],
  four_corners: [4],
  diag_main: [4],
  diag_anti: [4],
  letter_x: [8],
  letter_t: [8],
  letter_l: [9],
  full: [24],
}

describe('pattern catalog', () => {
  it('has every PatternKey exactly once in display order', () => {
    expect(new Set(PATTERN_KEYS).size).toBe(PATTERN_KEYS.length)
    expect([...PATTERN_KEYS].sort()).toEqual(Object.keys(PATTERNS).sort())
    expect(PATTERN_KEYS.at(-1)).toBe('custom')
    expect(CATALOG_PATTERN_KEYS).not.toContain('custom')
    expect(CATALOG_PATTERN_KEYS).toHaveLength(11)
  })

  it.each(Object.keys(EXPECTED) as Array<keyof typeof EXPECTED>)('%s has the hand-checked alternatives', (key) => {
    expect(PATTERNS[key].key).toBe(key)
    expect(PATTERNS[key].masks).toEqual(EXPECTED[key])
    expect(patternMasks(key)).toEqual(EXPECTED[key])
    expect(new Set(PATTERNS[key].masks).size).toBe(PATTERNS[key].masks.length)
  })

  it('has the documented alternative counts', () => {
    const counts = Object.fromEntries(CATALOG_PATTERN_KEYS.map((k) => [k, PATTERNS[k].masks.length]))
    expect(counts).toEqual({
      line_h: 5,
      two_lines_h: 10,
      line_v: 5,
      line_any: 12,
      four_corners: 1,
      diag_main: 1,
      diag_anti: 1,
      letter_x: 1,
      letter_t: 1,
      letter_l: 1,
      full: 1,
    })
  })

  it.each(Object.keys(NUMBERS_NEEDED) as Array<keyof typeof NUMBERS_NEEDED>)(
    '%s needs the right amount of numbers (free centre counted as marked)',
    (key) => {
      expect(PATTERNS[key].masks.map((m) => popcount(m & ~(1 << 12)))).toEqual(NUMBERS_NEEDED[key])
    },
  )

  it('uses the documented Portuguese names', () => {
    expect(patternDefaultName('line_h')).toBe('Uma linha horizontal')
    expect(patternDefaultName('line_any')).toBe('Uma linha (horizontal, vertical ou diagonal)')
    expect(patternDefaultName('diag_anti')).toBe('Diagonal secundária')
    expect(patternDefaultName('full')).toBe('Cartela cheia')
    expect(patternDefaultName('custom')).toBe('Personalizado')
    expect(patternDefaultName('nope')).toBeNull()
    expect(patternDefaultName('')).toBeNull()
    expect(patternDefaultName('toString')).toBeNull()
  })

  it('handles unknown keys and custom', () => {
    expect(patternMasks('custom')).toBeNull()
    expect(patternMasks('LINE_H')).toBeNull()
    expect(patternMasks('__proto__')).toBeNull()
    expect(isPatternKey('line_v')).toBe(true)
    expect(isPatternKey('constructor')).toBe(false)
    expect(isPatternKey(3)).toBe(false)
  })

  it('stageMasks resolves catalog and custom masks', () => {
    expect(stageMasks('line_v')).toEqual(COL)
    expect(stageMasks('line_v', 7)).toEqual(COL) // custom mask ignored for catalog keys
    expect(stageMasks('custom', 7)).toEqual([7])
    expect(stageMasks('custom', 0)).toBeNull()
    expect(stageMasks('custom', 2 ** 25)).toBeNull()
    expect(stageMasks('custom', null)).toBeNull()
    expect(stageMasks('custom')).toBeNull()
  })

  it('catalog is immutable', () => {
    expect(Object.isFrozen(PATTERNS)).toBe(true)
    expect(Object.isFrozen(PATTERNS.line_h.masks)).toBe(true)
    const copy = patternMasks('line_h')!
    copy.push(1)
    expect(PATTERNS.line_h.masks).toHaveLength(5)
  })
})
