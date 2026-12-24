import { LoaderCircleIcon, WifiOffIcon } from 'lucide-react'
import type { ConnectionBadgeProps, ConnectionState } from '@/types/contracts'
import { cn } from '@/lib/utils'

const LABELS: Record<ConnectionState, string> = {
  live: 'Ao vivo',
  connecting: 'Conectando…',
  reconnecting: 'Reconectando…',
  offline: 'Sem conexão',
}

const STYLES: Record<ConnectionState, string> = {
  live: 'border-success/30 bg-success/10 text-success',
  connecting: 'border-input bg-muted text-muted-foreground',
  reconnecting: 'border-warning/40 bg-gold-soft text-gold-foreground',
  offline: 'border-destructive/40 bg-destructive/10 text-destructive',
}

/** Indicador de conexão em tempo real — sempre com texto, nunca só cor. */
export function ConnectionBadge({ state, className }: ConnectionBadgeProps) {
  return (
    <span
      data-slot="connection-badge"
      data-state={state}
      role="status"
      aria-live="polite"
      className={cn(
        'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-bold whitespace-nowrap',
        STYLES[state],
        className,
      )}
    >
      {state === 'live' && (
        <span aria-hidden="true" className="relative flex size-2.5">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />
          <span className="relative inline-flex size-2.5 rounded-full bg-success" />
        </span>
      )}
      {(state === 'connecting' || state === 'reconnecting') && (
        <LoaderCircleIcon aria-hidden="true" className="size-3.5 animate-spin" />
      )}
      {state === 'offline' && <WifiOffIcon aria-hidden="true" className="size-3.5" />}
      {LABELS[state]}
    </span>
  )
}
