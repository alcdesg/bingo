/**
 * Pattern catalog. MUST match `engine.pattern_masks` / `engine.pattern_default_name`
 * in supabase/migrations/20261224000100_engine.sql (checked by sql-parity.test.ts).
 */
import type { PatternKey } from '@/types/contracts'
import { FULL_MASK, GRID_SIZE } from './constants'
import { colMask, maskFromCells, rowMask, validateMask } from './mask'

/** Catalog keys (everything except 'custom'). */
export type CatalogPatternKey = Exclude<PatternKey, 'custom'>

export interface PatternDefinition {
  key: PatternKey
  /** Default Portuguese name. */
  name: string
  /** Alternatives; a card wins if `(marked & m) === m` for any `m`. Empty for 'custom'. */
  masks: readonly number[]
}

const ROWS = Array.from({ length: GRID_SIZE }, (_, r) => rowMask(r))
const COLS = Array.from({ length: GRID_SIZE }, (_, c) => colMask(c))
const DIAG_MAIN = maskFromCells([0, 6, 12, 18, 24])
const DIAG_ANTI = maskFromCells([4, 8, 12, 16, 20])

function rowPairs(): number[] {
  const out: number[] = []
  for (let a = 0; a < GRID_SIZE; a++) {
    for (let b = a + 1; b < GRID_SIZE; b++) out.push(ROWS[a] | ROWS[b])
  }
  return out
}

function def(key: PatternKey, name: string, masks: number[]): PatternDefinition {
  return Object.freeze({ key, name, masks: Object.freeze(masks) })
}

/** All patterns, keyed. */
export const PATTERNS: Readonly<Record<PatternKey, PatternDefinition>> = Object.freeze({
  line_h: def('line_h', 'Uma linha horizontal', [...ROWS]),
  two_lines_h: def('two_lines_h', 'Duas linhas horizontais', rowPairs()),
  line_v: def('line_v', 'Uma linha vertical', [...COLS]),
  line_any: def('line_any', 'Uma linha (horizontal, vertical ou diagonal)', [
    ...ROWS,
    ...COLS,
    DIAG_MAIN,
    DIAG_ANTI,
  ]),
  four_corners: def('four_corners', 'Quatro cantos', [maskFromCells([0, 4, 20, 24])]),
  diag_main: def('diag_main', 'Diagonal principal', [DIAG_MAIN]),
  diag_anti: def('diag_anti', 'Diagonal secundária', [DIAG_ANTI]),
  letter_x: def('letter_x', 'Letra X', [DIAG_MAIN | DIAG_ANTI]),
  letter_t: def('letter_t', 'Letra T', [ROWS[0] | COLS[2]]),
  letter_l: def('letter_l', 'Letra L', [COLS[0] | ROWS[4]]),
  full: def('full', 'Cartela cheia', [FULL_MASK]),
  custom: def('custom', 'Personalizado', []),
})

/** Display order for UI presets (catalog first, 'custom' last). */
export const PATTERN_KEYS: readonly PatternKey[] = Object.freeze([
  'line_h',
  'line_v',
  'line_any',
  'two_lines_h',
  'four_corners',
  'diag_main',
  'diag_anti',
  'letter_x',
  'letter_t',
  'letter_l',
  'full',
  'custom',
] as const)

/** Catalog keys only (no 'custom'), in display order. */
export const CATALOG_PATTERN_KEYS: readonly CatalogPatternKey[] = Object.freeze(
  PATTERN_KEYS.filter((k): k is CatalogPatternKey => k !== 'custom'),
)

export function isPatternKey(key: unknown): key is PatternKey {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(PATTERNS, key)
}

/** Default Portuguese name, or null for an unknown key (mirrors `engine.pattern_default_name`). */
export function patternDefaultName(key: string): string | null {
  return isPatternKey(key) ? PATTERNS[key].name : null
}

/**
 * Catalog alternatives for `key`, or null for an unknown key or 'custom'
 * (mirrors `engine.pattern_masks`).
 */
export function patternMasks(key: string): number[] | null {
  if (!isPatternKey(key) || key === 'custom') return null
  return [...PATTERNS[key].masks]
}

/**
 * Masks the server will use for a stage: catalog masks for catalog keys,
 * `[customMask]` for 'custom' with a valid mask, null otherwise.
 */
export function stageMasks(key: PatternKey, customMask?: number | null): number[] | null {
  if (key === 'custom') return validateMask(customMask) ? [customMask] : null
  return patternMasks(key)
}
