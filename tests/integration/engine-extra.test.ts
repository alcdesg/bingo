/**
 * Engine on the Supabase stack DB (gap found in review: src/engine/sql-parity.test.ts
 * needs a PLAIN PostgreSQL and is skipped in CI, so the SQL engine that actually
 * runs inside the RPCs was never exercised there). Read-only: only calls the
 * pure/random functions of schema `engine` as the DB owner.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { generateCard, isValidCard, markedMask, matches, missingCells, PATTERN_KEYS, patternMasks, seededRng } from '../../src/engine'
import { assertStackUp, closeDb, q } from './helpers'

beforeAll(async () => {
  await assertStackUp()
})

afterAll(async () => {
  await closeDb()
})

describe('engine (SQL on the Supabase stack)', () => {
  it('engine.generate_card() × 1000: all valid (SQL and TS), distinct, column ranges respected, roughly uniform', async () => {
    const rows = await q<{ numbers: number[]; ok: boolean }>(
      `select c as numbers, engine.is_valid_card(c) as ok from (select engine.generate_card() c from generate_series(1, 1000)) t`,
    )
    expect(rows).toHaveLength(1000)
    expect(rows.every((r) => r.ok)).toBe(true)
    expect(rows.every((r) => isValidCard(r.numbers))).toBe(true)
    expect(new Set(rows.map((r) => r.numbers.join(','))).size).toBe(1000)
    // frequency of each ball: B/I/G/O numbers appear in 5/15 of the cards, N in 4/15
    const freq = new Array<number>(76).fill(0)
    for (const r of rows) for (const n of r.numbers) if (n > 0) freq[n]++
    for (let n = 1; n <= 75; n++) {
      const expected = 1000 * (n >= 31 && n <= 45 ? 4 / 15 : 5 / 15)
      expect(freq[n], `ball ${n}`).toBeGreaterThan(expected * 0.75)
      expect(freq[n], `ball ${n}`).toBeLessThan(expected * 1.25)
    }
    // the smallest number of a column lands in row 0 (sorted columns) — checked by isValidCard,
    // and the free centre is always 0
    expect(rows.every((r) => r.numbers[12] === 0)).toBe(true)
  })

  it('pattern_masks on the stack equals the TS catalog', async () => {
    for (const key of PATTERN_KEYS) {
      const r = await q<{ m: number[] | null }>('select engine.pattern_masks($1) m', [key])
      expect(r[0].m, key).toEqual(patternMasks(key))
    }
  })

  it('marked_mask / matches / missing_cells parity with TS on 300 random (card, draws, pattern) triples', async () => {
    const rng = seededRng(20261224)
    const cases: { numbers: number[]; drawn: number[]; masks: number[] }[] = []
    for (let i = 0; i < 300; i++) {
      const numbers = generateCard(rng)
      const all = Array.from({ length: 75 }, (_, k) => k + 1)
      for (let k = all.length - 1; k > 0; k--) {
        const j = Math.floor(rng() * (k + 1))
        ;[all[k], all[j]] = [all[j], all[k]]
      }
      const drawn = all.slice(0, Math.floor(rng() * 76))
      const key = PATTERN_KEYS[i % PATTERN_KEYS.length]
      const masks = key === 'custom' ? [1 + Math.floor(rng() * (2 ** 25 - 1))] : patternMasks(key)!
      cases.push({ numbers, drawn, masks })
    }
    const rows = await q<{ i: number; marked: number; ok: boolean; missing: number }>(
      `select (t.ord - 1)::int i,
              engine.marked_mask(array(select jsonb_array_elements_text(t.c->'numbers')::smallint),
                                 array(select jsonb_array_elements_text(t.c->'drawn')::smallint)) marked,
              engine.matches(engine.marked_mask(array(select jsonb_array_elements_text(t.c->'numbers')::smallint),
                                                array(select jsonb_array_elements_text(t.c->'drawn')::smallint)),
                             array(select jsonb_array_elements_text(t.c->'masks')::int)) ok,
              engine.missing_cells(engine.marked_mask(array(select jsonb_array_elements_text(t.c->'numbers')::smallint),
                                                      array(select jsonb_array_elements_text(t.c->'drawn')::smallint)),
                                   array(select jsonb_array_elements_text(t.c->'masks')::int)) missing
         from jsonb_array_elements($1::jsonb) with ordinality t(c, ord) order by t.ord`,
      [JSON.stringify(cases)],
    )
    expect(rows).toHaveLength(300)
    let mismatches = 0
    rows.forEach((r) => {
      const c = cases[r.i]
      const m = markedMask(c.numbers, c.drawn)
      if (r.marked !== m || r.ok !== matches(m, c.masks) || r.missing !== missingCells(m, c.masks)) mismatches++
    })
    expect(mismatches).toBe(0)
  })

  it('engine.random_int(75) × 30000 hits every value and passes a loose chi-square', async () => {
    const rows = await q<{ v: number; n: number }>(
      'select v, count(*)::int n from (select engine.random_int(75) v from generate_series(1, 30000)) t group by v order by v',
    )
    expect(rows.map((r) => r.v)).toEqual(Array.from({ length: 75 }, (_, i) => i))
    const e = 30000 / 75
    const chi = rows.reduce((s, r) => s + (r.n - e) ** 2 / e, 0)
    // df = 74; p(chi > 130) ≈ 5e-5
    expect(chi).toBeLessThan(130)
  })
})
