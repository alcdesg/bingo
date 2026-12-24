/**
 * 25-bit cell masks: bit `i` represents card cell `index i`
 * (`index = row * 5 + col`). All masks fit in a signed 32-bit int, so plain JS
 * bitwise operators are safe and identical to Postgres `int` arithmetic.
 */
import { CELL_COUNT, FULL_MASK, GRID_SIZE } from './constants'

/** Bit of cell `index` (0..24). */
export function cellBit(index: number): number {
  if (!Number.isInteger(index) || index < 0 || index >= CELL_COUNT) {
    throw new RangeError(`invalid cell index: ${index}`)
  }
  return 1 << index
}

/** Cell index of (`row`, `col`). */
export function cellIndex(row: number, col: number): number {
  if (!Number.isInteger(row) || row < 0 || row >= GRID_SIZE) throw new RangeError(`invalid row: ${row}`)
  if (!Number.isInteger(col) || col < 0 || col >= GRID_SIZE) throw new RangeError(`invalid col: ${col}`)
  return row * GRID_SIZE + col
}

/** Mask with the given cell indexes set. */
export function maskFromCells(cells: Iterable<number>): number {
  let mask = 0
  for (const i of cells) mask |= cellBit(i)
  return mask
}

/** Cell indexes (ascending) set in `mask`. */
export function cellsFromMask(mask: number): number[] {
  const cells: number[] = []
  for (let i = 0; i < CELL_COUNT; i++) if (mask & (1 << i)) cells.push(i)
  return cells
}

/** True if cell `index` is set in `mask`. */
export function hasCell(mask: number, index: number): boolean {
  return (mask & cellBit(index)) !== 0
}

/** Number of set bits (cells) in a 25-bit mask. */
export function popcount(mask: number): number {
  let v = mask & FULL_MASK
  let count = 0
  while (v !== 0) {
    v &= v - 1
    count++
  }
  return count
}

/** Valid pattern mask: integer with `0 < mask < 2^25` (same as `engine.validate_mask`). */
export function validateMask(mask: unknown): mask is number {
  return typeof mask === 'number' && Number.isInteger(mask) && mask > 0 && mask <= FULL_MASK
}

/** Mask of row `row` (0 = top). */
export function rowMask(row: number): number {
  let m = 0
  for (let c = 0; c < GRID_SIZE; c++) m |= 1 << cellIndex(row, c)
  return m
}

/** Mask of column `col` (0 = B). */
export function colMask(col: number): number {
  let m = 0
  for (let r = 0; r < GRID_SIZE; r++) m |= 1 << cellIndex(r, col)
  return m
}
