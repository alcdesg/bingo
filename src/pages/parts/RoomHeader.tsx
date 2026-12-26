import type { ReactNode } from 'react'
import { WifiOffIcon } from 'lucide-react'
import type { ConnectionState, SnapshotRoom } from '@/types/contracts'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { ConnectionBadge, Logo, StatusPill } from '@/components/bingo'
import { cn } from '@/lib/utils'
import { getTheme } from '@/themes/themes'
import { ThemeRibbon } from '@/themes/ThemeRibbon'

/**
 * Cabeçalho fixo das telas de sala: voltar/sair, nome, estado da partida e da
 * conexão. Celular: [voltar] nome [ações] na 1ª linha, estados na 2ª.
 */
export function RoomHeader({
  room,
  connection,
  back,
  right,
  showCode = false,
  className,
}: {
  room: SnapshotRoom
  connection: ConnectionState
  /** Botão de voltar/sair (BackButton). */
  back?: ReactNode
  right?: ReactNode
  showCode?: boolean
  className?: string
}) {
  const emoji = getTheme(room.theme).decor.emoji
  return (
    <header
      className={cn(
        'sticky top-0 z-30 border-b bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur',
        className,
      )}
    >
      <ThemeRibbon />
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 gap-y-1.5 px-3 py-1.5 sm:px-4">
        {back}
        <Logo size="sm" showText={false} className="hidden sm:inline-flex" />
        <div className="min-w-0 flex-1 basis-0">
          <p className="line-clamp-3 font-display text-lg sm:line-clamp-2 leading-tight font-extrabold break-words">
            {room.name}
            {emoji && (
              <span aria-hidden="true" className="ml-1.5">
                {emoji}
              </span>
            )}
          </p>
          {showCode && (
            <p className="text-sm text-muted-foreground">
              Código <span className="font-mono font-bold tracking-widest text-foreground">{room.code}</span>
            </p>
          )}
        </div>
        <div className="order-last flex w-full flex-wrap items-center gap-1.5 sm:order-none sm:w-auto">
          <StatusPill status={room.status} pauseReason={room.pause_reason} />
          <ConnectionBadge state={connection} />
        </div>
        {right && <div className="flex shrink-0 items-center gap-1">{right}</div>}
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
