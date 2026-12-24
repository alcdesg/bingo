import type { RecentDrawsProps } from '@/types/contracts'
import { cn } from '@/lib/utils'
import { COLUMN_BG, columnOf, letterOf } from './letters'

/**
 * Últimos números sorteados, do mais recente para o mais antigo.
 * Para mostrar só os "anteriores" ao número em destaque, passe
 * `drawn.slice(0, -1)`.
 */
export function RecentDraws({ drawn, max = 5, className }: RecentDrawsProps) {
  const recent = drawn.slice(-Math.max(0, max)).reverse()

  if (recent.length === 0) {
    return (
      <p data-slot="recent-draws" className={cn('text-sm text-muted-foreground', className)}>
        Nenhum número sorteado ainda.
      </p>
    )
  }

  return (
    <ol
      data-slot="recent-draws"
      aria-label="Últimos números sorteados, do mais recente ao mais antigo"
      className={cn('flex flex-wrap items-center gap-2', className)}
    >
      {recent.map((n, idx) => (
        <li
          key={`${n}-${idx}`}
          data-number={n}
          aria-label={`${letterOf(n)} ${n}${idx === 0 ? ', mais recente' : ''}`}
          className={cn(
            'flex size-12 flex-col items-center justify-center rounded-full leading-none text-white shadow-sm',
            COLUMN_BG[columnOf(n)],
            idx === 0 ? 'ring-3 ring-gold ring-offset-2 ring-offset-background' : 'opacity-90',
          )}
        >
          <span aria-hidden="true" className="text-[0.625rem] font-black">
            {letterOf(n)}
          </span>
          <span aria-hidden="true" className="font-display text-lg font-black tabular">
            {n}
          </span>
        </li>
      ))}
    </ol>
  )
}
