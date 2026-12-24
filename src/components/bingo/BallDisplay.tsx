import type { BallDisplayProps } from '@/types/contracts'
import { cn } from '@/lib/utils'
import { COLUMN_BG, columnOf, letterOf } from './letters'

const SIZES = {
  md: 'size-28',
  lg: 'size-44 sm:size-56',
  /** TV: ocupa boa parte da tela, legível do outro lado da sala. */
  xl: 'size-[max(16rem,min(62vh,44vw))]',
} as const

/**
 * Bola do número atual. A animação de "nova bola" reinicia quando `seq` muda
 * (o elemento é remontado via `key`). Com "reduzir movimento" a animação é
 * desligada pelo CSS global.
 */
export function BallDisplay({ number, size = 'md', seq, className }: BallDisplayProps) {
  const hasNumber = number != null && number >= 1 && number <= 75

  return (
    <div
      data-slot="ball-display"
      data-size={size}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={cn('@container relative shrink-0', SIZES[size], className)}
    >
      {hasNumber ? (
        <div
          key={seq ?? number}
          data-number={number}
          className={cn(
            'animate-ball-pop flex size-full items-center justify-center rounded-full shadow-[inset_-0.5rem_-0.75rem_1.5rem_rgba(0,0,0,0.25),0_0.5rem_1.5rem_rgba(0,0,0,0.2)]',
            COLUMN_BG[columnOf(number)],
          )}
        >
          <div className="flex size-[70%] flex-col items-center justify-center rounded-full bg-white shadow-[inset_0_-0.25rem_0.5rem_rgba(0,0,0,0.08)]">
            <span
              aria-hidden="true"
              className="font-display text-[12cqw] leading-none font-black text-foreground/70"
            >
              {letterOf(number)}
            </span>
            <span
              aria-hidden="true"
              className="font-display text-[33cqw] leading-[0.95] font-black tracking-tight text-foreground tabular"
            >
              {number}
            </span>
          </div>
          <span className="sr-only">
            Número sorteado: {letterOf(number)} {number}
          </span>
        </div>
      ) : (
        <div className="flex size-full items-center justify-center rounded-full border-4 border-dashed border-input bg-muted p-[12%] text-center">
          <span className="font-display text-[11cqw] leading-tight font-extrabold text-muted-foreground">
            Aguardando sorteio
          </span>
        </div>
      )}
    </div>
  )
}
