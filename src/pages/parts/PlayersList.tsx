import { useState } from 'react'
import { UserXIcon, UsersIcon } from 'lucide-react'
import { toast } from 'sonner'
import type { RoomSnapshot, SnapshotPlayer } from '@/types/contracts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EmptyState, rpcErrorMessage } from '@/components/bingo'
import { api, errorCode } from '@/lib/api'
import { plural } from '@/lib/game'
import { cn } from '@/lib/utils'
import { ConfirmDialog } from './ConfirmDialog'

function time(iso: string) {
  try {
    return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

/** Jogadores com presença ao vivo, cartelas e remoção (só no lobby). */
export function PlayersList({
  snapshot,
  onlineIds,
  mutate,
  disabled,
}: {
  snapshot: RoomSnapshot
  onlineIds: ReadonlySet<string>
  mutate: <T>(fn: () => Promise<T>) => Promise<T>
  disabled: boolean
}) {
  const [toRemove, setToRemove] = useState<SnapshotPlayer | null>(null)
  const [busy, setBusy] = useState(false)
  const players = snapshot.players
  const active = players.filter((p) => p.status === 'active')
  const online = active.filter((p) => onlineIds.has(p.id)).length
  const lobby = snapshot.room.status === 'lobby'

  async function remove() {
    if (!toRemove) return
    setBusy(true)
    try {
      await mutate(() => api.removePlayer(snapshot.room.id, toRemove.id))
      toast.success(`${toRemove.name} foi removido.`)
    } catch (err) {
      toast.error(rpcErrorMessage(errorCode(err)))
    } finally {
      setBusy(false)
      setToRemove(null)
    }
  }

  return (
    <section className="flex flex-col gap-2" aria-labelledby="players-title">
      <h2 id="players-title" className="flex items-center gap-2 font-display text-xl font-extrabold">
        <UsersIcon aria-hidden="true" className="size-5" /> Jogadores ({active.length})
      </h2>
      <p className="text-sm text-muted-foreground" data-testid="players-online">
        {plural(online, 'conectado agora', 'conectados agora')} · {plural(snapshot.total_cards, 'cartela', 'cartelas')}
      </p>
      {players.length === 0 ? (
        <EmptyState
          icon={<UsersIcon />}
          title="Ninguém entrou ainda"
          description="Compartilhe o link ou o QR code com a família."
        />
      ) : (
        <ul className="flex flex-col gap-1.5" data-testid="players-list">
          {players.map((p) => {
            const removed = p.status === 'removed'
            const isOnline = onlineIds.has(p.id)
            return (
              <li key={p.id} className="flex min-h-12 items-center gap-3 rounded-xl border bg-card px-3 py-1.5" data-testid="player-row">
                <span
                  className={cn('size-3 shrink-0 rounded-full', isOnline && !removed ? 'bg-success' : 'bg-input')}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <p className={cn('truncate font-bold', removed && 'text-muted-foreground line-through')}>{p.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {plural(p.card_count, 'cartela', 'cartelas')} · entrou {time(p.joined_at)} ·{' '}
                    {isOnline ? 'conectado' : 'desconectado'}
                  </p>
                </div>
                {removed && <Badge variant="outline">Removido</Badge>}
                {lobby && !removed && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remover ${p.name}`}
                    disabled={disabled}
                    onClick={() => setToRemove(p)}
                  >
                    <UserXIcon aria-hidden="true" />
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <ConfirmDialog
        open={toRemove !== null}
        onOpenChange={(o) => !o && setToRemove(null)}
        title={`Remover ${toRemove?.name ?? ''}?`}
        description="As cartelas serão apagadas."
        confirmLabel={busy ? 'Removendo…' : 'Remover'}
        destructive
        busy={busy}
        onConfirm={remove}
      />
    </section>
  )
}
