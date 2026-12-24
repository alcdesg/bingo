import type { RoomSnapshot } from '@/types/contracts'
import { Badge } from '@/components/ui/badge'
import { PatternPreview } from '@/components/bingo'
import { quotaText } from '@/lib/game'
import { cn } from '@/lib/utils'

/** Etapas e prêmios, com o estado de cada uma. */
export function StageList({ snapshot, className }: { snapshot: RoomSnapshot; className?: string }) {
  return (
    <ol className={cn('flex flex-col gap-2', className)}>
      {snapshot.stages.map((st) => (
        <li
          key={st.id}
          className={cn(
            'flex items-center gap-3 rounded-xl border bg-card px-3 py-2',
            st.status === 'active' && 'border-primary ring-2 ring-primary/20',
            st.status === 'completed' && 'opacity-75',
          )}
        >
          <span className="w-5 text-center font-black text-muted-foreground">{st.position}</span>
          <PatternPreview masks={st.masks} size="sm" />
          <div className="min-w-0 flex-1">
            <p className="truncate font-bold">{st.pattern_name}</p>
            <p className="truncate text-sm text-muted-foreground">
              {st.prize || 'Sem prêmio'} · {quotaText(snapshot, st)}
            </p>
          </div>
          {st.status === 'active' && <Badge>Agora</Badge>}
          {st.status === 'completed' && <Badge variant="gold">Concluída</Badge>}
        </li>
      ))}
    </ol>
  )
}
