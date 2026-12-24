// @vitest-environment node
/**
 * SQL ↔ TS parity and SQL engine tests.
 *
 * Runs against a PLAIN local PostgreSQL (never the Supabase stack DB): creates a
 * throwaway database, installs pgcrypto in schema `extensions` (as on
 * Supabase), loads supabase/migrations/20261224000100_engine.sql and compares
 * every engine function with the TypeScript mirror.
 *
 * Connection: ENGINE_PG_URL, default postgresql://postgres:postgres@127.0.0.1:5432/postgres.
 * The whole file is skipped (with a logged reason) if the server is unreachable.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { generateCard, isValidCard, seededRng } from './card'
import type { Rng } from './card'
import { markedMask, matches, missingCells } from './evaluate'
import { validateMask } from './mask'
import { PATTERN_KEYS, patternDefaultName, patternMasks } from './patterns'
import { BASE_CARD, MALFORMED_SQL_CARDS } from './__fixtures__/cards'

const ADMIN_URL = process.env.ENGINE_PG_URL ?? 'postgresql://postgres:postgres@127.0.0.1:5432/postgres'
const MIGRATION = fileURLToPath(new URL('../../supabase/migrations/20261224000100_engine.sql', import.meta.url))
const TEST_DB = `bingo_engine_test_${process.pid}`
const SLOW = 60_000

async function probe(): Promise<string | null> {
  const c = new pg.Client({ connectionString: ADMIN_URL, connectionTimeoutMillis: 3000 })
  try {
    await c.connect()
    await c.query('select 1')
    return null
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  } finally {
    await c.end().catch(() => {})
  }
}

const unavailable = await probe()
if (unavailable) {
  // process.stderr (not console) so the reason is shown even though every test is skipped.
  process.stderr.write(
    `\n[sql-parity] SKIPPED: cannot connect to PostgreSQL at ${ADMIN_URL.replace(/:[^:@/]*@/, ':***@')} (${unavailable}). ` +
      'Set ENGINE_PG_URL to a plain PostgreSQL 15+ server to run the SQL engine tests.\n',
  )
}

function shuffled(rng: Rng): number[] {
  const a = Array.from({ length: 75 }, (_, i) => i + 1)
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

describe.skipIf(unavailable !== null)('engine SQL (PostgreSQL) — parity with TS', () => {
  let admin: pg.Client
  let db: pg.Client

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: ADMIN_URL })
    await admin.connect()
    await admin.query(`drop database if exists ${TEST_DB} with (force)`)
    await admin.query(`create database ${TEST_DB}`)
    const url = new URL(ADMIN_URL)
    url.pathname = `/${TEST_DB}`
    db = new pg.Client({ connectionString: url.toString() })
    await db.connect()
    await db.query('create schema extensions; create extension pgcrypto schema extensions;')
    const sql = readFileSync(MIGRATION, 'utf8')
    await db.query(sql)
    // idempotent: applying twice must not fail
    await db.query(sql)
  }, SLOW)

  afterAll(async () => {
    await db?.end().catch(() => {})
    if (admin) {
      await admin.query(`drop database if exists ${TEST_DB} with (force)`).catch(() => {})
      await admin.end().catch(() => {})
    }
  })

  const q = async <T extends pg.QueryResultRow>(text: string, params: unknown[] = []) =>
    (await db.query<T>(text, params)).rows

  describe('function metadata and privileges', () => {
    it('declares volatility, search_path and no PUBLIC execute', async () => {
      const rows = await q<{ name: string; volatility: string; config: string[] | null; acl: string | null; secdef: boolean }>(
        `select p.proname as name, p.provolatile::text as volatility, p.proconfig as config,
                p.proacl::text as acl, p.prosecdef as secdef
           from pg_proc p where p.pronamespace = 'engine'::regnamespace order by 1`,
      )
      const byName = Object.fromEntries(rows.map((r) => [r.name, r]))
      expect(Object.keys(byName).sort()).toEqual(
        [
          'generate_card',
          'is_valid_card',
          'marked_mask',
          'matches',
          'missing_cells',
          'pattern_default_name',
          'pattern_masks',
          'random_int',
          'validate_mask',
        ].sort(),
      )
      for (const r of rows) {
        expect(r.volatility, r.name).toBe(r.name === 'random_int' || r.name === 'generate_card' ? 'v' : 'i')
        expect(r.config, r.name).toEqual(['search_path=""'])
        expect(r.secdef, r.name).toBe(false)
        // ACL must be explicit (revoked) and contain no PUBLIC entry ("=X/…")
        expect(r.acl, r.name).not.toBeNull()
        expect(r.acl!, r.name).not.toMatch(/[{,]=/)
      }
      const [schema] = await q<{ acl: string }>(`select nspacl::text as acl from pg_namespace where nspname = 'engine'`)
      expect(schema.acl).not.toMatch(/[{,]=/)
    })
  })

  describe('catalog', () => {
    it('pattern_masks matches the TS catalog for every key and unknown keys', async () => {
      const keys: (string | null)[] = [...PATTERN_KEYS, 'nope', '', 'LINE_H', ' line_h', null]
      const rows = await q<{ k: string | null; masks: number[] | null; name: string | null }>(
        `select k, engine.pattern_masks(k) as masks, engine.pattern_default_name(k) as name
           from unnest($1::text[]) with ordinality as t(k, o) order by o`,
        [keys],
      )
      expect(rows).toHaveLength(keys.length)
      rows.forEach((r, i) => {
        const key = keys[i]
        expect(r.masks, String(key)).toEqual(key === null ? null : patternMasks(key))
        expect(r.name, String(key)).toEqual(key === null ? null : patternDefaultName(key))
      })
      expect(rows.find((r) => r.k === 'custom')!.masks).toBeNull()
      expect(rows.find((r) => r.k === 'custom')!.name).toBe('Personalizado')
    })

    it('validate_mask matches TS', async () => {
      const values: (number | null)[] = [0, 1, -1, 31, 4096, 2 ** 25 - 1, 2 ** 25, 2 ** 31 - 1, -(2 ** 31), 12345, null]
      const rows = await q<{ ok: boolean }>(
        'select engine.validate_mask(v) as ok from unnest($1::int[]) with ordinality as t(v, o) order by o',
        [values],
      )
      rows.forEach((r, i) => expect(r.ok, String(values[i])).toBe(validateMask(values[i])))
    })
  })

  describe('cards', () => {
    it(
      'engine.generate_card() produces 1000 valid, distinct cards (SQL and TS validation)',
      async () => {
        const rows = await q<{ card: number[]; valid: boolean }>(
          `select c as card, engine.is_valid_card(c) as valid
             from (select engine.generate_card() as c from generate_series(1, 1000)) s`,
        )
        expect(rows).toHaveLength(1000)
        const freq = new Array<number>(76).fill(0)
        const seen = new Set<string>()
        for (const { card, valid } of rows) {
          expect(valid).toBe(true)
          expect(isValidCard(card)).toBe(true)
          seen.add(card.join(','))
          for (const v of card) freq[v]++
        }
        expect(seen.size).toBe(1000)
        // each number appears with roughly its expected frequency (±35%)
        for (let n = 1; n <= 75; n++) {
          const expected = n >= 31 && n <= 45 ? (1000 * 4) / 15 : (1000 * 5) / 15
          expect(freq[n], `number ${n}`).toBeGreaterThan(expected * 0.65)
          expect(freq[n], `number ${n}`).toBeLessThan(expected * 1.35)
        }
        expect(freq[0]).toBe(1000) // exactly one free cell per card
      },
      SLOW,
    )

    it('engine.is_valid_card accepts TS-generated cards', async () => {
      const rng = seededRng(2412)
      const cards = Array.from({ length: 300 }, () => generateCard(rng))
      const rows = await q<{ valid: boolean }>(
        `select engine.is_valid_card(array(select jsonb_array_elements_text(c)::smallint)) as valid
           from jsonb_array_elements($1::jsonb) as c`,
        [JSON.stringify(cards)],
      )
      expect(rows).toHaveLength(300)
      expect(rows.every((r) => r.valid)).toBe(true)
      expect((await q<{ v: boolean }>('select engine.is_valid_card($1::smallint[]) as v', [[...BASE_CARD]]))[0].v).toBe(true)
    })

    it.each(MALFORMED_SQL_CARDS.map((c) => [c.name, c.card] as const))(
      'engine.is_valid_card rejects %s (as does TS)',
      async (_name, card) => {
        expect(isValidCard(card)).toBe(false)
        const [row] = await q<{ v: boolean }>('select engine.is_valid_card($1::smallint[]) as v', [card])
        expect(row.v).toBe(false)
      },
    )

    it('engine.is_valid_card rejects SQL-only malformed arrays', async () => {
      const [row] = await q<{ a: boolean; b: boolean; c: boolean }>(
        `select engine.is_valid_card(null) as a,
                engine.is_valid_card(('[0:24]=' || $1::smallint[]::text)::smallint[]) as b,
                engine.is_valid_card('{}'::smallint[]) as c`,
        [[...BASE_CARD]],
      )
      expect(row).toEqual({ a: false, b: false, c: false })
    })
  })

  describe('evaluation parity (marked_mask, matches, missing_cells)', () => {
    it(
      'matches TS for random cards, draw sequences, catalog and custom masks',
      async () => {
        const rng = seededRng(1224)
        const sqlCards = (await q<{ c: number[] }>('select engine.generate_card() as c from generate_series(1, 150)')).map(
          (r) => r.c,
        )
        const cards = [...sqlCards, ...Array.from({ length: 150 }, () => generateCard(rng)), [...BASE_CARD]]
        const catalog = PATTERN_KEYS.filter((k) => k !== 'custom')
        let checks = 0
        for (const card of cards) {
          const draws = shuffled(rng)
          const prefixes = [0, 75, 1 + Math.floor(rng() * 74), 1 + Math.floor(rng() * 74), 20 + Math.floor(rng() * 30)]
          const custom = [1 + Math.floor(rng() * (2 ** 25 - 1)), 1 + Math.floor(rng() * (2 ** 25 - 1))]
          for (const len of prefixes) {
            const drawn = draws.slice(0, len)
            const rows = await q<{ k: string; marked: number; m: boolean; miss: number | null }>(
              `with c as (select engine.marked_mask($1::smallint[], $2::smallint[]) as marked)
               select k, c.marked, engine.matches(c.marked, x.masks) as m, engine.missing_cells(c.marked, x.masks) as miss
                 from c, lateral (
                   select k, engine.pattern_masks(k) as masks from unnest($3::text[]) k
                   union all select 'custom', $4::int[]
                 ) x`,
              [card, drawn, catalog, custom],
            )
            const marked = markedMask(card, drawn)
            expect(rows).toHaveLength(catalog.length + 1)
            for (const r of rows) {
              const masks = r.k === 'custom' ? custom : patternMasks(r.k)!
              expect(r.marked).toBe(marked)
              expect(r.m, `${r.k} card=${card} drawn=${drawn}`).toBe(matches(marked, masks))
              expect(r.miss, `${r.k} card=${card} drawn=${drawn}`).toBe(missingCells(marked, masks))
              checks++
            }
          }
        }
        expect(checks).toBe(301 * 5 * 12)
      },
      SLOW,
    )

    it('edge cases: null/empty inputs', async () => {
      const [r] = await q<Record<string, unknown>>(
        `select engine.marked_mask($1::smallint[], null) as null_drawn,
                engine.marked_mask($1::smallint[], '{}') as empty_drawn,
                engine.marked_mask(null, '{1,2}') as null_card,
                engine.marked_mask($1::smallint[], '{0}') as zero_drawn,
                engine.matches(33554431, '{}') as m_empty,
                engine.matches(33554431, null) as m_null,
                engine.matches(4096, '{4096}') as m_free,
                engine.missing_cells(33554431, '{}') as miss_empty,
                engine.missing_cells(4096, null) as miss_null,
                engine.missing_cells(4096, '{33554431}') as miss_full`,
        [[...BASE_CARD]],
      )
      expect(r).toEqual({
        null_drawn: 4096,
        empty_drawn: 4096,
        null_card: null,
        zero_drawn: 4096,
        m_empty: false,
        m_null: false,
        m_free: true,
        miss_empty: null,
        miss_null: null,
        miss_full: 24,
      })
      expect(markedMask(BASE_CARD, [0])).toBe(4096)
      expect(matches(4096, [4096])).toBe(true)
      expect(missingCells(4096, [33554431])).toBe(24)
    })
  })

  describe('engine.random_int', () => {
    it(
      '75 buckets × 20000 samples: in range, all buckets hit, chi-square within loose bound',
      async () => {
        const N = 75 * 20_000
        const rows = await q<{ v: number; n: number }>(
          `select v, count(*)::int as n
             from (select engine.random_int(75) as v from generate_series(1, $1::int)) s
            group by v order by v`,
          [N],
        )
        expect(rows.map((r) => r.v)).toEqual(Array.from({ length: 75 }, (_, i) => i))
        const expected = N / 75
        const chi2 = rows.reduce((s, r) => s + (r.n - expected) ** 2 / expected, 0)
        // df = 74: mean 74, sd ≈ 12.2. Bound 150 ⇒ false-failure probability < 1e-6.
        expect(chi2).toBeLessThan(150)
        expect(rows.reduce((s, r) => s + r.n, 0)).toBe(N)
      },
      SLOW,
    )

    it(
      'non-power-of-two and extreme ranges stay in [0, max)',
      async () => {
        const [r] = await q<Record<string, number>>(
          `select min(a) as a_min, max(a) as a_max, min(b) as b_min, max(b) as b_max,
                  min(c) as c_min, max(c) as c_max, avg(c)::float8 as c_avg,
                  count(distinct b)::int as b_distinct
             from (select engine.random_int(1) as a, engine.random_int(3) as b,
                          engine.random_int(2147483647) as c
                     from generate_series(1, 30000)) s`,
        )
        expect(r.a_min).toBe(0)
        expect(r.a_max).toBe(0)
        expect(r.b_min).toBe(0)
        expect(r.b_max).toBe(2)
        expect(r.b_distinct).toBe(3)
        expect(r.c_min).toBeGreaterThanOrEqual(0)
        expect(r.c_max).toBeLessThan(2147483647)
        // mean of U[0, 2^31-1) ≈ 1.07e9; sd of mean ≈ 3.6e6
        expect(Math.abs(r.c_avg - 2147483646 / 2)).toBeLessThan(3e7)
      },
      SLOW,
    )

    it('rejects non-positive or null max', async () => {
      for (const v of [0, -1, -2147483648, null]) {
        await expect(db.query('select engine.random_int($1::int)', [v])).rejects.toThrow(/p_max must be > 0/)
      }
    })
  })
})
