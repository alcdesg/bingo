import type { NumberBoardProps } from '@/types/contracts'
import { cn } from '@/lib/utils'
import { COLUMN_BG, LETTERS } from './letters'

const SIZES = {
  sm: { gap: 'gap-0.5', letter: 'w-5 text-xs rounded-sm', cell: 'h-5 text-[0.6875rem] rounded-sm', head: 'text-sm' },
  md: {
    gap: 'gap-0.5 sm:gap-1',
    letter: 'w-5 text-xs sm:w-8 sm:text-base rounded-sm sm:rounded-md',
    cell: 'h-5 text-[0.6875rem] sm:h-auto sm:aspect-square sm:text-sm rounded-sm sm:rounded-md',
    head: 'text-base',
  },
  lg: { gap: 'gap-1.5', letter: 'w-14 text-3xl rounded-lg', cell: 'aspect-square text-xl xl:text-3xl rounded-lg', head: 'text-2xl' },
} as const

/** Painel 5×15 (B..O × 15) com todos os números; sorteados preenchidos. */
export function NumberBoard({ drawn, last = null, size = 'md', className }: NumberBoardProps) {
  const s = SIZES[size]
  const set = new Set(drawn)
  const count = set.size

  return (
    <div data-slot="number-board" data-size={size} className={cn('flex w-full flex-col gap-2', className)}>
      <div className={cn('flex items-baseline justify-between gap-2', s.head)}>
        <span className="font-bold text-muted-foreground">Números sorteados</span>
        <span className="font-display font-black tabular" aria-label={`${count} de 75 números sorteados`}>
          <span data-slot="number-board-count">{count}/75</span>
        </span>
      </div>
      <div role="table" aria-label="Painel de números sorteados" className={cn('flex flex-col', s.gap)}>
        {LETTERS.map((letter, c) => (
          <div key={letter} role="row" className={cn('flex items-stretch', s.gap)}>
            <div
              role="rowheader"
              className={cn(
                'flex shrink-0 items-center justify-center font-display font-black text-white',
                COLUMN_BG[c],
                s.letter,
              )}
            >
              {letter}
            </div>
            <div className={cn('grid flex-1 grid-cols-15', s.gap)}>
              {Array.from({ length: 15 }, (_, k) => {
                const n = c * 15 + k + 1
                const isDrawn = set.has(n)
                const isLast = last != null && n === last
                return (
                  <div
                    key={n}
                    role="cell"
                    data-number={n}
                    data-drawn={isDrawn || undefined}
                    data-last={isLast || undefined}
                    aria-label={`${letter} ${n}, ${isDrawn ? 'sorteado' : 'não sorteado'}${isLast ? ', último número' : ''}`}
                    className={cn(
                      'flex min-w-0 items-center justify-center font-bold tabular select-none',
                      s.cell,
                      isDrawn
                        ? cn(COLUMN_BG[c], 'font-black text-white shadow-sm')
                        : 'bg-muted text-muted-foreground',
                      isLast && 'relative z-10 scale-110 ring-3 ring-gold ring-offset-1 ring-offset-background',
                    )}
                  >
                    <span aria-hidden="true">{n}</span>
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
