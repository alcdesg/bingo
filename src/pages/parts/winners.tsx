import { useMemo, useState } from 'react'
import { EyeIcon, ShuffleIcon, TrophyIcon } from 'lucide-react'
import type { RoomSnapshot, SnapshotWinner } from '@/types/contracts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { BingoCard, WinnerBanner } from '@/components/bingo'
import { displayMarks, drawnNumbers, winnerView } from '@/lib/game'

export function TieLabel({ w }: { w: SnapshotWinner }) {
  if (w.selection === 'tie_random') {
    return (
      <Badge variant="gold">
        <ShuffleIcon aria-hidden="true" /> sorteio de desempate entre {w.tie_size}
      </Badge>
    )
  }
  if (w.tie_size > 1) return <Badge variant="outline">empate: {w.tie_size} ganharam juntos</Badge>
  return null
}

/** Dialog com a cartela vencedora destacada. */
export function WinnerCardDialog({
  snapshot,
  winner,
  onOpenChange,
}: {
  snapshot: RoomSnapshot
  winner: SnapshotWinner | null
  onOpenChange: (open: boolean) => void
}) {
  const drawn = useMemo(() => new Set(drawnNumbers(snapshot.draws)), [snapshot.draws])
  const view = winner ? winnerView(snapshot, winner) : null
  return (
    <Dialog open={winner !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Cartela de {winner?.player_name}</DialogTitle>
          <DialogDescription>
            {view?.stage?.pattern_name} · bola {winner?.draw_seq} de 75
          </DialogDescription>
        </DialogHeader>
        {view?.card ? (
          <BingoCard
            numbers={view.card.numbers}
            drawn={drawn}
            winningMask={view.winningMask}
            markedMask={displayMarks(snapshot, view.card)}
            cardNo={view.card.card_no}
            size="lg"
            className="mx-auto"
          />
        ) : (
          <p className="text-muted-foreground">Cartela indisponível.</p>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Banners "BINGO!" para os ganhadores do momento. */
export function WinnerAnnouncements({
  snapshot,
  winners,
  meId,
  showCardButton = false,
  size = 'md',
  cheer,
}: {
  snapshot: RoomSnapshot
  winners: SnapshotWinner[]
  meId?: string | null
  showCardButton?: boolean
  size?: 'md' | 'lg'
  /** Comemoração do tema ("Que presente!"), dentro do banner. */
  cheer?: string
}) {
  const [open, setOpen] = useState<SnapshotWinner | null>(null)
  if (winners.length === 0) return null
  return (
    <div className="flex flex-col gap-3" data-testid="winner-banners">
      {winners.map((w) => {
        const st = snapshot.stages.find((s) => s.id === w.stage_id)
        const mine = meId != null && w.player_id === meId
        return (
          <div key={w.id} className="flex flex-col items-center gap-2">
            {mine && (
              <p className="font-display text-3xl font-black text-festive" data-testid="you-won">
                Você ganhou!
              </p>
            )}
            <WinnerBanner
              playerName={w.player_name}
              prize={st?.prize ?? ''}
              patternName={st?.pattern_name ?? ''}
              cardNo={w.card_no}
              tieSize={w.tie_size}
              size={size}
              cheer={cheer}
            />
            {w.selection === 'tie_random' && <TieLabel w={w} />}
            {showCardButton && (
              <Button variant="outline" onClick={() => setOpen(w)}>
                <EyeIcon aria-hidden="true" /> Ver cartela
              </Button>
            )}
          </div>
        )
      })}
      {showCardButton && <WinnerCardDialog snapshot={snapshot} winner={open} onOpenChange={(o) => !o && setOpen(null)} />}
    </div>
  )
}

/** Resumo: ganhadores por etapa. */
export function WinnersSummary({
  snapshot,
  onShowCard,
  title = 'Ganhadores',
}: {
  snapshot: RoomSnapshot
  onShowCard?: (w: SnapshotWinner) => void
  title?: string
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <TrophyIcon aria-hidden="true" className="size-5 text-warning" /> {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {snapshot.stages.map((st) => {
          const ws = snapshot.winners.filter((w) => w.stage_id === st.id)
          return (
            <div key={st.id} className="flex flex-col gap-1">
              <p className="font-bold">
                {st.position}. {st.pattern_name}
                {st.prize && <span className="font-normal text-muted-foreground"> — {st.prize}</span>}
              </p>
              {ws.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sem ganhador</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {ws.map((w) => (
                    <li key={w.id} className="flex flex-wrap items-center gap-2" data-testid="winner-row">
                      <span className="font-bold">{w.player_name}</span>
                      <span className="text-sm text-muted-foreground">cartela nº {w.card_no} · bola {w.draw_seq}</span>
                      <TieLabel w={w} />
                      {onShowCard && (
                        <Button size="sm" variant="ghost" onClick={() => onShowCard(w)}>
                          Ver cartela
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}
