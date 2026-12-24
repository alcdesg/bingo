import { describe, expect, it } from 'vitest'
import { closestAlternative, markedMask, matches, missingCells } from './evaluate'
import { CATALOG_PATTERN_KEYS, PATTERNS } from './patterns'
import { cellsFromMask, maskFromCells, popcount } from './mask'
import { generateCard, seededRng } from './card'
import type { Rng } from './card'
import { BASE_CARD } from './__fixtures__/cards'

const FREE = 1 << 12
const numbersAt = (card: readonly number[], cells: number[]) => cells.filter((i) => i !== 12).map((i) => card[i])

function shuffled(rng: Rng): number[] {
  const a = Array.from({ length: 75 }, (_, i) => i + 1)
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** Index (1-based draw count) at which `card` first satisfies `masks`, or null. */
function firstWinningDraw(card: readonly number[], masks: readonly number[], draws: number[]): number | null {
  const drawn = new Set<number>()
  if (matches(markedMask(card, drawn), masks)) return 0
  for (let k = 0; k < draws.length; k++) {
    drawn.add(draws[k])
    if (matches(markedMask(card, drawn), masks)) return k + 1
  }
  return null
}

describe('markedMask', () => {
  it('always marks the free centre', () => {
    expect(markedMask(BASE_CARD, [])).toBe(FREE)
    expect(markedMask(BASE_CARD, new Set())).toBe(FREE)
  })

  it('marks drawn numbers only', () => {
    expect(markedMask(BASE_CARD, [1, 65, 70])).toBe(FREE | 1 | (1 << 24))
    expect(markedMask(BASE_CARD, new Set([33]))).toBe(FREE | (1 << 17))
    // numbers not on the card do nothing; 0 is never a ball
    expect(markedMask(BASE_CARD, [6, 21, 35, 51, 66, 0])).toBe(FREE)
  })

  it('accepts any iterable and ignores duplicates', () => {
    function* gen() {
      yield 16
      yield 16
      yield 46
    }
    expect(markedMask(BASE_CARD, gen())).toBe(FREE | (1 << 1) | (1 << 3))
  })

  it('marks everything when all 75 are drawn', () => {
    expect(markedMask(BASE_CARD, Array.from({ length: 75 }, (_, i) => i + 1))).toBe(0x1ffffff)
  })
})

describe('matches / missingCells on crafted cards', () => {
  const card = BASE_CARD

  it('line_h: centre row needs only 4 numbers', () => {
    const masks = PATTERNS.line_h.masks
    expect(missingCells(markedMask(card, []), masks)).toBe(4)
    const marked = markedMask(card, [3, 18, 48])
    expect(matches(marked, masks)).toBe(false)
    expect(missingCells(marked, masks)).toBe(1)
    expect(matches(markedMask(card, [3, 18, 48, 63]), masks)).toBe(true)
  })

  it('line_h: top row', () => {
    const masks = PATTERNS.line_h.masks
    expect(matches(markedMask(card, [1, 16, 31, 46]), masks)).toBe(false)
    expect(matches(markedMask(card, [1, 16, 31, 46, 61]), masks)).toBe(true)
  })

  it('line_v vs line_h', () => {
    const colB = [1, 2, 3, 4, 5]
    expect(matches(markedMask(card, colB), PATTERNS.line_v.masks)).toBe(true)
    expect(matches(markedMask(card, colB), PATTERNS.line_h.masks)).toBe(false)
    expect(matches(markedMask(card, colB), PATTERNS.line_any.masks)).toBe(true)
    // N column: 4 numbers + free centre
    expect(matches(markedMask(card, [31, 32, 33, 34]), PATTERNS.line_v.masks)).toBe(true)
  })

  it('diagonals count the free centre', () => {
    const main = [1, 17, 49, 65]
    const anti = [61, 47, 19, 5]
    expect(matches(markedMask(card, main), PATTERNS.diag_main.masks)).toBe(true)
    expect(matches(markedMask(card, main), PATTERNS.diag_anti.masks)).toBe(false)
    expect(matches(markedMask(card, anti), PATTERNS.diag_anti.masks)).toBe(true)
    expect(matches(markedMask(card, main), PATTERNS.line_any.masks)).toBe(true)
    expect(matches(markedMask(card, anti), PATTERNS.line_any.masks)).toBe(true)
    expect(matches(markedMask(card, main), PATTERNS.letter_x.masks)).toBe(false)
    expect(missingCells(markedMask(card, main), PATTERNS.letter_x.masks)).toBe(4)
    expect(matches(markedMask(card, [...main, ...anti]), PATTERNS.letter_x.masks)).toBe(true)
  })

  it('four corners', () => {
    expect(matches(markedMask(card, [1, 61, 5]), PATTERNS.four_corners.masks)).toBe(false)
    expect(missingCells(markedMask(card, [1, 61, 5]), PATTERNS.four_corners.masks)).toBe(1)
    expect(matches(markedMask(card, [1, 61, 5, 65]), PATTERNS.four_corners.masks)).toBe(true)
  })

  it('letters T and L', () => {
    const t = numbersAt(card, cellsFromMask(PATTERNS.letter_t.masks[0]))
    expect(t).toEqual([1, 16, 31, 46, 61, 32, 33, 34])
    expect(matches(markedMask(card, t), PATTERNS.letter_t.masks)).toBe(true)
    expect(matches(markedMask(card, t.slice(1)), PATTERNS.letter_t.masks)).toBe(false)
    const l = numbersAt(card, cellsFromMask(PATTERNS.letter_l.masks[0]))
    expect(l).toEqual([1, 2, 3, 4, 5, 20, 34, 50, 65])
    expect(matches(markedMask(card, l), PATTERNS.letter_l.masks)).toBe(true)
    expect(missingCells(markedMask(card, l.slice(0, 7)), PATTERNS.letter_l.masks)).toBe(2)
  })

  it('two horizontal lines needs two distinct rows', () => {
    const masks = PATTERNS.two_lines_h.masks
    const row0 = [1, 16, 31, 46, 61]
    const row2 = [3, 18, 48, 63]
    expect(matches(markedMask(card, row0), masks)).toBe(false)
    expect(missingCells(markedMask(card, row0), masks)).toBe(4)
    expect(matches(markedMask(card, [...row0, ...row2]), masks)).toBe(true)
    // two columns are not two lines
    expect(matches(markedMask(card, [1, 2, 3, 4, 5, 16, 17, 18, 19, 20]), masks)).toBe(false)
  })

  it('full card only after all 24 numbers', () => {
    const masks = PATTERNS.full.masks
    const nums = card.filter((n) => n !== 0)
    expect(nums).toHaveLength(24)
    for (let k = 0; k < 24; k++) {
      const marked = markedMask(card, nums.slice(0, k))
      expect(matches(marked, masks)).toBe(false)
      expect(missingCells(marked, masks)).toBe(24 - k)
    }
    expect(matches(markedMask(card, nums), masks)).toBe(true)
    expect(missingCells(markedMask(card, nums), masks)).toBe(0)
  })

  it('custom masks', () => {
    const plus = maskFromCells([2, 7, 10, 11, 12, 13, 14, 17, 22])
    expect(matches(markedMask(card, [31, 32, 3, 18, 48, 63, 33, 34]), [plus])).toBe(true)
    expect(missingCells(markedMask(card, [31]), [plus])).toBe(7)
    // a mask that is only the free cell is satisfied immediately
    expect(matches(markedMask(card, []), [FREE])).toBe(true)
  })

  it('empty alternative list never matches', () => {
    expect(matches(0x1ffffff, [])).toBe(false)
    expect(missingCells(0x1ffffff, [])).toBeNull()
    expect(closestAlternative(0x1ffffff, [])).toBeNull()
  })
})

describe('closestAlternative', () => {
  it('returns the alternative with the fewest missing cells', () => {
    const marked = markedMask(BASE_CARD, [2, 17, 32, 3, 18])
    const best = closestAlternative(marked, PATTERNS.line_h.masks)!
    // row 2 (centre row) misses 48, 63; row 1 misses 47, 62 — tie, first wins
    expect(best).toEqual({ mask: PATTERNS.line_h.masks[1], index: 1, missing: 2, missingMask: maskFromCells([8, 9]) })
    const best2 = closestAlternative(markedMask(BASE_CARD, [2, 17, 32, 3, 18, 48]), PATTERNS.line_h.masks)!
    expect(best2.index).toBe(2)
    expect(best2.missing).toBe(1)
    expect(cellsFromMask(best2.missingMask)).toEqual([14])
  })
})

describe('simulated games', () => {
  it('missing never increases and drops by at most 1 per draw; match ⇔ missing = 0', () => {
    const rng = seededRng(424242)
    for (let g = 0; g < 200; g++) {
      const card = generateCard(rng)
      const draws = shuffled(rng)
      for (const key of CATALOG_PATTERN_KEYS) {
        const masks = PATTERNS[key].masks
        const drawn = new Set<number>()
        let prev = missingCells(markedMask(card, drawn), masks)!
        let won = false
        for (const n of draws) {
          drawn.add(n)
          const marked = markedMask(card, drawn)
          const miss = missingCells(marked, masks)!
          expect(miss).toBeLessThanOrEqual(prev)
          expect(prev - miss).toBeLessThanOrEqual(1)
          expect(matches(marked, masks)).toBe(miss === 0)
          if (won) expect(miss).toBe(0) // once won, always won
          won ||= miss === 0
          prev = miss
        }
        expect(won).toBe(true) // every pattern completes after 75 draws
      }
    }
  })

  it('full card wins exactly at the draw of its last number', () => {
    const rng = seededRng(5)
    for (let g = 0; g < 300; g++) {
      const card = generateCard(rng)
      const draws = shuffled(rng)
      const last = Math.max(...card.filter((n) => n !== 0).map((n) => draws.indexOf(n))) + 1
      expect(firstWinningDraw(card, PATTERNS.full.masks, draws)).toBe(last)
      expect(last).toBeGreaterThanOrEqual(24)
    }
  })

  it('detects ties: two cards completing on the same draw', () => {
    const a = [...BASE_CARD]
    // card B shares only 61 (top-right) with A's top row
    const b = [6, 21, 35, 51, 61, 7, 22, 36, 52, 66, 8, 23, 0, 53, 67, 9, 24, 37, 54, 68, 10, 25, 38, 55, 69]
    const draws = [1, 16, 31, 46, 6, 21, 35, 51, 61, 2, 3]
    const wa = firstWinningDraw(a, PATTERNS.line_h.masks, draws)
    const wb = firstWinningDraw(b, PATTERNS.line_h.masks, draws)
    expect(wa).toBe(9)
    expect(wb).toBe(9)
    // and with the same draws, a card missing 61 does not win
    const c = [...BASE_CARD]
    c[4] = 62
    c[9] = 63
    c[14] = 64
    c[19] = 65
    c[24] = 66
    expect(firstWinningDraw(c, PATTERNS.line_h.masks, draws)).toBeNull()
  })

  it('ties are common across many cards for line patterns (sanity)', () => {
    const rng = seededRng(77)
    let tiedGames = 0
    for (let g = 0; g < 100; g++) {
      const cards = Array.from({ length: 40 }, () => generateCard(rng))
      const draws = shuffled(rng)
      const firsts = cards.map((c) => firstWinningDraw(c, PATTERNS.line_any.masks, draws)!)
      const min = Math.min(...firsts)
      if (firsts.filter((f) => f === min).length > 1) tiedGames++
      expect(min).toBeGreaterThanOrEqual(4)
    }
    expect(tiedGames).toBeGreaterThan(0)
  })

  it('popcount of marked equals 1 + numbers drawn from the card', () => {
    const rng = seededRng(11)
    for (let g = 0; g < 200; g++) {
      const card = generateCard(rng)
      const drawn = shuffled(rng).slice(0, Math.floor(rng() * 76))
      const onCard = card.filter((n) => n !== 0 && drawn.includes(n)).length
      expect(popcount(markedMask(card, drawn))).toBe(1 + onCard)
    }
  })
})
