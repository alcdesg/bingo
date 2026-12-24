/**
 * Shared card fixtures for engine tests (TS and SQL parity).
 * Not imported by application code.
 */

/**
 * A simple valid card. Columns hold the lowest numbers of each range:
 *
 *    B   I   N   G   O
 *    1  16  31  46  61
 *    2  17  32  47  62
 *    3  18  ★   48  63
 *    4  19  33  49  64
 *    5  20  34  50  65
 */
export const BASE_CARD: readonly number[] = Object.freeze([
  1, 16, 31, 46, 61,
  2, 17, 32, 47, 62,
  3, 18, 0, 48, 63,
  4, 19, 33, 49, 64,
  5, 20, 34, 50, 65,
])

function withCell(index: number, value: number | null): (number | null)[] {
  const c: (number | null)[] = [...BASE_CARD]
  c[index] = value
  return c
}

function swap(a: number, b: number): number[] {
  const c = [...BASE_CARD]
  ;[c[a], c[b]] = [c[b], c[a]]
  return c
}

/**
 * Malformed cards expressible as a Postgres `smallint[]` (so both
 * `isValidCard` and `engine.is_valid_card` must reject them).
 */
export const MALFORMED_SQL_CARDS: ReadonlyArray<{ name: string; card: unknown[] }> = [
  { name: 'empty', card: [] },
  { name: '24 cells', card: BASE_CARD.slice(0, 24) },
  { name: '26 cells', card: [...BASE_CARD, 66] },
  { name: 'all zeros', card: new Array(25).fill(0) },
  { name: 'centre not free (35)', card: withCell(12, 35) },
  { name: 'centre negative', card: withCell(12, -1) },
  { name: 'null cell', card: withCell(7, null) },
  { name: 'null centre', card: withCell(12, null) },
  { name: 'zero outside centre', card: withCell(0, 0) },
  { name: 'negative number', card: withCell(0, -1) },
  { name: 'B column holds 16', card: withCell(20, 16) },
  { name: 'I column holds 15', card: withCell(1, 15) },
  { name: 'N column holds 46', card: withCell(22, 46) },
  { name: 'G column holds 61', card: withCell(23, 61) },
  { name: 'O column holds 76', card: withCell(24, 76) },
  { name: 'O column holds 60', card: withCell(4, 60) },
  { name: 'duplicate in B column', card: withCell(5, 1) },
  { name: 'duplicate in N column', card: withCell(17, 32) },
  { name: 'unsorted B column (rows 0/1 swapped)', card: swap(0, 5) },
  { name: 'unsorted O column (rows 3/4 swapped)', card: swap(19, 24) },
  { name: 'unsorted N column around centre', card: swap(7, 17) },
  { name: 'transposed (column-major) card', card: transpose(BASE_CARD) },
  { name: 'B column descending', card: [5, 16, 31, 46, 61, 4, 17, 32, 47, 62, 3, 18, 0, 48, 63, 2, 19, 33, 49, 64, 1, 20, 34, 50, 65] },
  { name: '2-D 5x5 array', card: [0, 1, 2, 3, 4].map((r) => BASE_CARD.slice(r * 5, r * 5 + 5)) },
]

function transpose(card: readonly number[]): number[] {
  const out: number[] = []
  for (let i = 0; i < 25; i++) out.push(card[(i % 5) * 5 + Math.floor(i / 5)])
  return out
}
