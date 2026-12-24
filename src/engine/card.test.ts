import { describe, expect, it } from 'vitest'
import { generateCard, isValidCard, randomInt, seededRng } from './card'
import { BASE_CARD, MALFORMED_SQL_CARDS } from './__fixtures__/cards'

function checkCard(card: number[]): void {
  expect(card).toHaveLength(25)
  expect(card[12]).toBe(0)
  for (let c = 0; c < 5; c++) {
    const col = [0, 1, 2, 3, 4].filter((r) => !(c === 2 && r === 2)).map((r) => card[r * 5 + c])
    expect(col).toHaveLength(c === 2 ? 4 : 5)
    for (const v of col) {
      expect(Number.isInteger(v)).toBe(true)
      expect(v).toBeGreaterThanOrEqual(15 * c + 1)
      expect(v).toBeLessThanOrEqual(15 * c + 15)
    }
    expect(new Set(col).size).toBe(col.length)
    expect(col).toEqual([...col].sort((a, b) => a - b))
  }
  // 24 distinct numbers overall
  expect(new Set(card.filter((v) => v !== 0)).size).toBe(24)
  expect(isValidCard(card)).toBe(true)
}

describe('generateCard', () => {
  it('generates 2000 valid cards (seeded)', () => {
    const rng = seededRng(20261224)
    const seen = new Set<string>()
    const freq = new Array<number>(76).fill(0)
    for (let i = 0; i < 2000; i++) {
      const card = generateCard(rng)
      checkCard(card)
      seen.add(card.join(','))
      for (const v of card) freq[v]++
    }
    expect(seen.size).toBe(2000) // collisions are astronomically unlikely
    // every number appears; frequencies near 2000*5/15 ≈ 667 (N: 533)
    for (let n = 1; n <= 75; n++) {
      const expected = n >= 31 && n <= 45 ? 2000 * 4 / 15 : 2000 * 5 / 15
      expect(freq[n]).toBeGreaterThan(expected * 0.75)
      expect(freq[n]).toBeLessThan(expected * 1.25)
    }
  })

  it('generates valid cards with the default RNG', () => {
    for (let i = 0; i < 500; i++) checkCard(generateCard())
  })

  it('is deterministic for a given seed', () => {
    expect(generateCard(seededRng(1))).toEqual(generateCard(seededRng(1)))
    expect(generateCard(seededRng(1))).not.toEqual(generateCard(seededRng(2)))
  })

  it('handles extreme RNG outputs (0 and just below 1)', () => {
    checkCard(generateCard(() => 0))
    checkCard(generateCard(() => 0.9999999999))
  })
})

describe('randomInt', () => {
  it('stays in range', () => {
    const rng = seededRng(7)
    for (let i = 0; i < 1000; i++) {
      const v = randomInt(75, rng)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(75)
    }
    expect(randomInt(1, rng)).toBe(0)
  })

  it('rejects non-positive max', () => {
    expect(() => randomInt(0)).toThrow(RangeError)
    expect(() => randomInt(-3)).toThrow(RangeError)
    expect(() => randomInt(2.5)).toThrow(RangeError)
  })
})

describe('isValidCard', () => {
  it('accepts the base card', () => {
    expect(isValidCard([...BASE_CARD])).toBe(true)
  })

  it.each(MALFORMED_SQL_CARDS.map((c) => [c.name, c.card] as const))('rejects %s', (_name, card) => {
    expect(isValidCard(card)).toBe(false)
  })

  it('rejects TS-only malformed values', () => {
    const base = [...BASE_CARD] as unknown[]
    const at = (i: number, v: unknown) => {
      const c = [...base]
      c[i] = v
      return c
    }
    const cases: unknown[] = [
      null,
      undefined,
      'card',
      42,
      {},
      { length: 25 },
      at(0, 1.5),
      at(0, Number.NaN),
      at(0, Number.POSITIVE_INFINITY),
      at(0, '1'),
      at(0, undefined),
      at(12, '0'),
      at(12, -0.5),
      new Array(25), // sparse
    ]
    const sparse = [...base]
    delete sparse[3]
    cases.push(sparse)
    for (const c of cases) expect(isValidCard(c)).toBe(false)
  })

  it('rejects any single-cell corruption of a valid card', () => {
    const rng = seededRng(99)
    for (let t = 0; t < 200; t++) {
      const card = generateCard(rng)
      const i = Math.floor(rng() * 25)
      const corrupted = [...card]
      // pick a value guaranteed to break it: another value already in the card,
      // 0 (outside the centre) or out of the column range
      const choices = i === 12 ? [1, 35, 75, -1] : [0, 76, -1, card[(i + 1) % 25] || 99]
      corrupted[i] = choices[Math.floor(rng() * choices.length)]
      if (corrupted[i] === card[i]) continue
      expect(isValidCard(corrupted)).toBe(false)
    }
  })
})
