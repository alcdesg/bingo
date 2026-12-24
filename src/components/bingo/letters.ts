/**
 * Helpers locais de letra/coluna (B I N G O). Duplicam intencionalmente a
 * convenção de src/engine para não acoplar a camada visual ao motor.
 * B 1–15, I 16–30, N 31–45, G 46–60, O 61–75.
 */
export const LETTERS = ['B', 'I', 'N', 'G', 'O'] as const
export type BingoLetter = (typeof LETTERS)[number]

/** Índice da coluna (0..4) de um número 1..75. */
export function columnOf(n: number): number {
  if (!Number.isInteger(n) || n < 1 || n > 75) {
    throw new RangeError(`Número fora do intervalo 1–75: ${n}`)
  }
  return Math.floor((n - 1) / 15)
}

/** Letra da coluna de um número 1..75. */
export function letterOf(n: number): BingoLetter {
  return LETTERS[columnOf(n)]
}

/** "B 7" — rótulo falado/escrito de uma bola. */
export function ballLabel(n: number): string {
  return `${letterOf(n)} ${n}`
}

/** Classes de cor por coluna (texto/fundo/borda). Strings completas para o Tailwind detectar. */
export const COLUMN_BG = ['bg-col-b', 'bg-col-i', 'bg-col-n', 'bg-col-g', 'bg-col-o'] as const
export const COLUMN_TEXT = ['text-col-b', 'text-col-i', 'text-col-n', 'text-col-g', 'text-col-o'] as const
export const COLUMN_BORDER = [
  'border-col-b',
  'border-col-i',
  'border-col-n',
  'border-col-g',
  'border-col-o',
] as const
export const COLUMN_RING = ['ring-col-b', 'ring-col-i', 'ring-col-n', 'ring-col-g', 'ring-col-o'] as const

/** Bit i ligado na máscara? (bit i = célula i, row-major). */
export function hasBit(mask: number | undefined | null, i: number): boolean {
  return mask != null && ((mask >>> i) & 1) === 1
}

/** Quantidade de bits ligados (células) em uma máscara de 25 bits. */
export function bitCount(mask: number): number {
  let m = mask >>> 0
  let c = 0
  while (m) {
    m &= m - 1
    c++
  }
  return c
}

export const FREE_INDEX = 12
export const FULL_MASK = (1 << 25) - 1
