/**
 * Card evaluation (display only — the server's `engine.*` functions are
 * authoritative). Mirrors `engine.marked_mask`, `engine.matches`,
 * `engine.missing_cells`.
 */
import { CELL_COUNT, FREE_CELL } from './constants'
import { popcount } from './mask'

/** Bits of cells whose number was drawn, plus the free centre cell (bit 12). */
export function markedMask(numbers: readonly number[], drawn: Iterable<number> | ReadonlySet<number>): number {
  const set: ReadonlySet<number> = drawn instanceof Set ? drawn : new Set(drawn)
  let mask = 1 << FREE_CELL
  const n = Math.min(numbers.length, CELL_COUNT)
  for (let i = 0; i < n; i++) {
    if (i !== FREE_CELL && set.has(numbers[i])) mask |= 1 << i
  }
  return mask
}

/** True if `(marked & m) === m` for some alternative `m`. Empty list → false. */
export function matches(marked: number, masks: readonly number[]): boolean {
  return masks.some((m) => (marked & m) === m)
}

/** Minimum cells still missing over the alternatives; null for an empty list. */
export function missingCells(marked: number, masks: readonly number[]): number | null {
  const best = closestAlternative(marked, masks)
  return best ? best.missing : null
}

export interface ClosestAlternative {
  /** The alternative mask (cells to highlight as a hint). */
  mask: number
  /** Position of the alternative in `masks`. */
  index: number
  /** Cells of `mask` not yet marked (0 = complete). */
  missing: number
  /** Mask of the cells still missing (`mask & ~marked`). */
  missingMask: number
}

/**
 * Alternative with the fewest missing cells (first one wins ties), or null
 * for an empty list. Used for UI hints ("falta 1").
 */
export function closestAlternative(marked: number, masks: readonly number[]): ClosestAlternative | null {
  let best: ClosestAlternative | null = null
  for (let index = 0; index < masks.length; index++) {
    const mask = masks[index]
    const missingMask = mask & ~marked
    const missing = popcount(missingMask)
    if (best === null || missing < best.missing) best = { mask, index, missing, missingMask }
  }
  return best
}
