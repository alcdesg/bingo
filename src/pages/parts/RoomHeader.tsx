import type { ReactNode } from 'react'
import { WifiOffIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { ConnectionState, SnapshotRoom } from '@/types/contracts'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { ConnectionBadge, Logo, StatusPill } from '@/components/bingo'
import { cn } from '@/lib/utils'

/** Cabeçalho fixo das telas de sala: marca, nome, estado da partida e da conexão. */
export function RoomHeader({
  room,
  connection,
  right,
  showCode = false,
  className,
}: {
  room: SnapshotRoom
  connection: ConnectionState
  right?: ReactNode
  showCode?: boolean
  className?: string
}) {
  return (
    <header
      className={cn(
        'sticky top-0 z-30 border-b bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur',
        className,
      )}
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2">
        <Link to="/" aria-label="Início" className="shrink-0">
          <Logo size="sm" showText={false} />
        </Link>
        <div className="min-w-[9rem] flex-1">
          <p className="truncate font-display text-lg leading-tight font-extrabold">{room.name}</p>
          {showCode && (
            <p className="text-sm text-muted-foreground">
              Código <span className="font-mono font-bold tracking-widest text-foreground">{room.code}</span>
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusPill status={room.status} pauseReason={room.pause_reason} />
          <ConnectionBadge state={connection} />
          {right}
        </div>
      </div>
      <ConnectionBanner connection={connection} />
    </header>
  )
}

/** Faixa de conexão: sem conexão = vermelho; reconectando = amarelo fino. */
export function ConnectionBanner({ connection }: { connection: ConnectionState }) {
  if (connection === 'offline') {
    return (
      <div className="mx-auto max-w-6xl px-4 pb-2">
        <Alert variant="destructive" data-testid="offline-banner">
          <WifiOffIcon aria-hidden="true" />
          <AlertDescription className="font-bold text-destructive">
            Sem conexão — os dados podem estar desatualizados
          </AlertDescription>
        </Alert>
      </div>
    )
  }
  if (connection === 'reconnecting') {
    return (
      <p role="status" className="bg-gold-soft px-4 py-1 text-center text-sm font-bold text-gold-foreground">
        Reconectando… Os números aparecem assim que voltar.
      </p>
    )
  }
  return null
}
