/**
 * 75-ball bingo constants. See docs/architecture.md §2.
 *
 * Card layout: 25 cells, row-major (`index = row * 5 + col`), row 0 = top,
 * col 0 = B. The centre cell (index 12) holds 0 and is always marked.
 */

export const GRID_SIZE = 5
export const CELL_COUNT = 25
/** Index of the free centre cell. */
export const FREE_CELL = 12
/** Highest ball number. */
export const MAX_NUMBER = 75
/** Numbers per column range (B 1–15, I 16–30, ...). */
export const NUMBERS_PER_COLUMN = 15
/** Mask with all 25 bits set (2^25 - 1). */
export const FULL_MASK = 0x1ffffff

export const COLUMN_LETTERS = ['B', 'I', 'N', 'G', 'O'] as const
export type ColumnLetter = (typeof COLUMN_LETTERS)[number]

/** Inclusive number range `[min, max]` of column `col` (0..4). */
export function columnRange(col: number): readonly [number, number] {
  if (!Number.isInteger(col) || col < 0 || col >= GRID_SIZE) {
    throw new RangeError(`invalid column: ${col}`)
  }
  return [col * NUMBERS_PER_COLUMN + 1, col * NUMBERS_PER_COLUMN + NUMBERS_PER_COLUMN]
}

/** True for an integer ball number in 1..75. */
export function isBallNumber(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_NUMBER
}

/** Column (0..4) of ball `n`. Throws for numbers outside 1..75. */
export function columnFor(n: number): number {
  if (!isBallNumber(n)) throw new RangeError(`invalid ball number: ${n}`)
  return Math.floor((n - 1) / NUMBERS_PER_COLUMN)
}

/** Column letter of ball `n` (1..15 → 'B', ..., 61..75 → 'O'). */
export function letterFor(n: number): ColumnLetter {
  return COLUMN_LETTERS[columnFor(n)]
}

/** Human label for a ball, e.g. `ballLabel(7) === 'B-7'`. */
export function ballLabel(n: number): string {
  return `${letterFor(n)}-${n}`
}
