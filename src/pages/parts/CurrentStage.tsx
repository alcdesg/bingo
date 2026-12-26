import type { RoomSnapshot } from '@/types/contracts'
import { PatternPreview } from '@/components/bingo'
import { currentStage, stageWinners } from '@/lib/game'
import { cn } from '@/lib/utils'

/** "Etapa 2 de 4 · Quatro cantos · Prêmio: Chocolate · falta 1 vaga". */
export function CurrentStage({
  snapshot,
  size = 'sm',
  className,
}: {
  snapshot: RoomSnapshot
  size?: 'sm' | 'md' | 'lg'
  className?: string
}) {
  const st = currentStage(snapshot)
  if (!st) return null
  const left = Math.max(0, st.winners_quota - stageWinners(snapshot, st.id).length)
  const lg = size === 'lg'
  return (
    <div className={cn('flex min-w-0 items-center gap-3', className)} data-testid="current-stage">
      <PatternPreview masks={st.masks} size={size === 'sm' ? 'xs' : 'md'} />
      <div className="min-w-0">
        <p className={cn('text-muted-foreground', lg ? 'text-2xl' : 'text-sm')}>
          Etapa {st.position} de {snapshot.stages.length}
        </p>
        <p className={cn('font-display leading-tight font-extrabold', lg ? 'text-4xl' : 'text-lg', !lg && 'break-words')}>
          {st.pattern_name}
        </p>
        <p className={cn('font-bold', lg ? 'text-3xl' : 'text-sm', !lg && 'break-words')}>
          Prêmio: <span className="text-primary">{st.prize || '—'}</span>
          {st.status === 'active' && (
            <span className={cn('font-normal text-muted-foreground', lg ? 'text-2xl' : 'text-sm')}>
              {' '}
              · {left === 1 ? 'falta 1 ganhador' : `faltam ${left} ganhadores`}
            </span>
          )}
        </p>
      </div>
    </div>
  )
}
