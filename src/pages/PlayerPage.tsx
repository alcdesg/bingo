import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { HandIcon, LayoutGridIcon, PauseIcon, SparklesIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Link, useParams } from 'react-router-dom'
import type { RoomLookup } from '@/types/contracts'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  BallDisplay,
  BingoCard,
  LoadingScreen,
  Logo,
  NumberBoard,
  RecentDraws,
  SoundToggle,
  StatusPill,
  rpcErrorMessage,
} from '@/components/bingo'
import { api, errorCode, type ApiErrorCode } from '@/lib/api'
import { normalizeCode } from '@/lib/code'
import {
  bannerWinners,
  canMarkCells,
  cardViews,
  currentStage,
  drawnNumbers,
  isManual,
  playerExcludedFromStage,
  plural,
} from '@/lib/game'
import { backTarget, leaveConfirm, paths } from '@/lib/nav'
import { playSound } from '@/lib/sound'
import { useLeave } from '@/hooks/useLeave'
import { useOnline } from '@/hooks/useOnline'
import { useReconnectToast } from '@/hooks/useReconnectToast'
import { useRoomLookup } from '@/hooks/useRoomLookup'
import { useRoomSync, type RoomSync } from '@/hooks/useRoomSync'
import { useRoomSounds } from '@/hooks/useSound'
import type { PresencePayload } from '@/lib/roomChannel'
import { getTheme, thanksLine } from '@/themes/themes'
import { ThemeRibbon } from '@/themes/ThemeRibbon'
import { THEME_PRIORITY, useDocumentTheme } from '@/themes/useDocumentTheme'
import { BackButton } from './parts/BackButton'
import { CurrentStage } from './parts/CurrentStage'
import { HomeButton, RoomError } from './parts/RoomError'
import { RoomHeader } from './parts/RoomHeader'
import { StageList } from './parts/StageList'
import { WinnerAnnouncements, WinnersSummary } from './parts/winners'

export default function PlayerPage() {
  const code = normalizeCode(useParams().code ?? '')
  const { lookup, error, loading, reload } = useRoomLookup(code)
  const [joined, setJoined] = useState<string | null>(null)
  // Convite: tema da sala (get_room_by_code). No jogo, quem manda é o snapshot.
  useDocumentTheme(joined || lookup?.is_player ? null : lookup?.theme, THEME_PRIORITY.lookup)

  if (joined) return <PlayerGame key={joined} roomId={joined} code={code} />
  if (loading) return <LoadingScreen message="Carregando a sala…" escape={<HomeButton />} />
  if (error || !lookup) return <RoomError code={error?.code ?? 'unknown'} onRetry={reload} />
  if (lookup.is_player) return <PlayerGame key={lookup.room_id} roomId={lookup.room_id} code={code} />
  if (!lookup.accepting_players) {
    return <RoomError code={lookup.status === 'finished' ? 'room_finished' : 'room_locked'} extra={hostLink(lookup)} />
  }
  return <JoinForm lookup={lookup} onJoined={setJoined} />
}

function hostLink(lookup: RoomLookup) {
  if (!lookup.is_host) return null
  return (
    <Button asChild size="lg">
      <Link to={paths.host(lookup.code)}>Ir para o painel</Link>
    </Button>
  )
}

function JoinForm({ lookup, onJoined }: { lookup: RoomLookup; onJoined: (roomId: string) => void }) {
  const online = useOnline()
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [fatal, setFatal] = useState<ApiErrorCode | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const n = name.trim()
    if (n.length < 1 || n.length > 30) {
      setError(rpcErrorMessage('invalid_name'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await api.joinRoom(lookup.code, n)
      onJoined(res.room_id)
    } catch (err) {
      const c = errorCode(err)
      if (c === 'room_locked' || c === 'room_finished' || c === 'player_removed' || c === 'room_not_found') setFatal(c)
      else setError(rpcErrorMessage(c))
      setBusy(false)
    }
  }

  if (fatal) return <RoomError code={fatal} />
  const back = backTarget('join', { code: lookup.code, isHost: lookup.is_host })
  const theme = getTheme(lookup.theme)

  return (
    <div className="flex min-h-svh flex-col">
      <header className="pt-[env(safe-area-inset-top)]">
        <ThemeRibbon />
        <div className="mx-auto flex w-full max-w-md items-center px-3 py-1.5">
          <BackButton label={back.label} to={back.to} />
        </div>
      </header>
      <form onSubmit={submit} className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-4 pt-2 pb-4" noValidate>
      <div className="flex justify-center">
        <Logo size="md" />
      </div>
      <div className="flex flex-col gap-2">
        <p className="text-center text-muted-foreground">Você foi convidado para</p>
        <Card>
          <CardContent className="flex flex-col items-center gap-2 text-center">
            {theme.decor.emoji && (
              <span aria-hidden="true" className="text-4xl">
                {theme.decor.emoji}
              </span>
            )}
            <h1 className="font-display text-2xl leading-tight font-black break-words" data-testid="room-name">
              {lookup.name}
            </h1>
            <StatusPill status={lookup.status} />
          </CardContent>
        </Card>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="player-name" className="text-base">
          Seu nome
        </Label>
        <Input
          id="player-name"
          autoFocus
          maxLength={30}
          autoComplete="nickname"
          enterKeyHint="go"
          placeholder="Ex.: Vó Maria"
          value={name}
          aria-invalid={Boolean(error)}
          aria-describedby="player-name-help"
          onChange={(e) => {
            setName(e.target.value)
            setError(null)
          }}
        />
        <p id="player-name-help" className={error ? 'text-sm font-bold text-destructive' : 'text-sm text-muted-foreground'}>
          {error ?? 'É assim que a família vai ver você se ganhar.'}
        </p>
      </div>
      <div className="mt-auto flex flex-col gap-2">
        {!online && <p className="text-center text-sm font-bold text-destructive">Sem conexão — aguarde para entrar.</p>}
        <Button type="submit" size="lg" disabled={busy || !online}>
          {busy ? 'Entrando…' : 'Entrar no bingo'}
        </Button>
        {hostLink(lookup)}
      </div>
    </form>
    </div>
  )
}

/**
 * Marcação manual: toca → RPC mark_cell → aplica o marked_mask devolvido pelo
 * banco. Enquanto a RPC não volta, a casa fica "aguardando" (sem UI otimista)
 * e novos toques nela são ignorados.
 */
function useCellMarking(sync: RoomSync) {
  const [pending, setPending] = useState<ReadonlyMap<string, number>>(new Map())
  const pendingRef = useRef(new Map<string, number>())
  const { applyMarkResult, refresh } = sync

  const update = (cardId: string, fn: (mask: number) => number) => {
    const next = new Map(pendingRef.current)
    const m = fn(next.get(cardId) ?? 0)
    if (m) next.set(cardId, m)
    else next.delete(cardId)
    pendingRef.current = next
    setPending(next)
  }

  const toggle = useCallback(
    async (cardId: string, index: number, marked: boolean) => {
      const bit = 1 << index
      if ((pendingRef.current.get(cardId) ?? 0) & bit) return
      update(cardId, (m) => m | bit)
      try {
        const res = await api.markCell(cardId, index, marked)
        applyMarkResult(res)
        playSound(marked ? 'mark' : 'unmark')
      } catch (err) {
        const c = errorCode(err)
        if (c === 'number_not_drawn') {
          toast(rpcErrorMessage(c), { id: 'number-not-drawn', duration: 2500 })
        } else {
          toast.error(rpcErrorMessage(c), { id: 'mark-error' })
          if (c !== 'network') void refresh()
        }
      } finally {
        update(cardId, (m) => m & ~bit)
      }
    },
    [applyMarkResult, refresh],
  )
  return { pending, toggle }
}

function PlayerGame({ roomId, code }: { roomId: string; code: string }) {
  const [presence, setPresence] = useState<PresencePayload | null>(null)
  const sync = useRoomSync(roomId, { presence })
  const { snapshot: s, connection, stale } = sync
  useReconnectToast(connection)
  useRoomSounds(s, s?.me.player_id ?? null)
  useDocumentTheme(s?.room.theme)
  const marking = useCellMarking(sync)
  const isHost = s?.me.is_host ?? false
  const back = backTarget('player', { code, isHost })
  const { leave, dialog: leaveDialog } = useLeave(back.to, leaveConfirm('player', { status: s?.room.status, isHost }))

  const me = s?.players.find((p) => p.id === s.me.player_id) ?? null
  const meId = me?.id ?? null
  const meName = me?.name ?? null
  // Presença: quem sou eu nesta sala (vem do snapshot do banco).
  if (meId && meName && (presence?.player_id !== meId || presence?.name !== meName)) {
    setPresence({ role: 'player', player_id: meId, name: meName })
  }

  const drawnList = useMemo(() => (s ? drawnNumbers(s.draws) : []), [s])
  const drawn = useMemo(() => new Set(drawnList), [drawnList])
  const views = useMemo(() => (s ? cardViews(s, drawn) : []), [s, drawn])
  const titleRef = useRef<HTMLHeadingElement>(null)
  const status = s?.room.status
  useEffect(() => {
    titleRef.current?.focus()
  }, [status])

  if (sync.fatal) return <RoomError code={sync.fatal.code} />
  if (!s) {
    if (sync.lastError) return <RoomError code={sync.lastError.code} onRetry={() => void sync.refresh()} />
    return <LoadingScreen message="Entrando na sala…" escape={<HomeButton />} />
  }
  if (!s.me.player_id) {
    // Host/TV sem cartela nesta sala.
    return <RoomError code="not_member" />
  }

  const room = s.room
  const theme = getTheme(room.theme)
  const stage = currentStage(s)
  const winnersNow = bannerWinners(s)
  const iWonNow = winnersNow.some((w) => w.player_id === s.me.player_id)
  const excluded =
    stage && stage.status === 'active' && playerExcludedFromStage(s, s.me.player_id, stage) &&
    !s.winners.some((w) => w.stage_id === stage.id && w.player_id === s.me.player_id)
  const playing = room.status === 'running' || room.status === 'paused'
  const activePlayers = s.players.filter((p) => p.status === 'active').length
  const manual = isManual(s)
  const tappable = canMarkCells(s)

  const cards = (
    <section aria-label={views.length > 1 ? 'Suas cartelas' : 'Sua cartela'} className="flex flex-col gap-2">
      {room.status === 'lobby' && (
        <h2 className="font-display text-xl font-extrabold">{views.length > 1 ? 'Suas cartelas' : 'Sua cartela'}</h2>
      )}
      {manual && room.status !== 'finished' && (
        <p
          className="flex items-center justify-center gap-2 text-center text-sm font-bold text-muted-foreground"
          data-testid="manual-hint"
        >
          <HandIcon aria-hidden="true" className="size-4" />
          {room.status === 'lobby'
            ? 'Nesta partida você marca: toque nos números sorteados na sua cartela.'
            : 'Toque nos números sorteados para marcar.'}
        </p>
      )}
      <div
        className={
          views.length > 1
            ? '-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-3'
            : 'flex justify-center'
        }
        data-testid="cards"
      >
        {views.map((v) => (
          <div key={v.card.id} className={views.length > 1 ? 'w-[88%] shrink-0 snap-center sm:w-auto' : 'w-full max-w-sm'}>
            <BingoCard
              numbers={v.card.numbers}
              drawn={drawn}
              lastNumber={manual ? null : room.last_draw_number}
              hintMask={v.hintMask}
              missing={v.missing}
              winningMask={v.winningMask}
              cardNo={v.card.card_no}
              size="md"
              className="mx-auto"
              markedMask={v.marks}
              onCellToggle={tappable ? (i, marked) => void marking.toggle(v.card.id, i, marked) : undefined}
              pendingMask={marking.pending.get(v.card.id) ?? 0}
              interactionDisabled={sync.actionsDisabled}
            />
          </div>
        ))}
      </div>
      {views.length > 1 && (
        <p className="text-center text-sm text-muted-foreground sm:hidden">Deslize para ver as outras cartelas.</p>
      )}
    </section>
  )

  return (
    <div className="flex min-h-svh flex-col" aria-busy={stale || undefined}>
      <div className="sticky top-0 z-30">
        <RoomHeader
          room={room}
          connection={connection}
          className="static"
          back={<BackButton label={back.label} shortLabel={back.label === 'Sair da sala' ? 'Sair' : undefined} onClick={leave} />}
          right={<SoundToggle />}
        />
        {playing && (
          <div className="border-b bg-background/95 backdrop-blur">
            <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-2">
              <BallDisplay number={room.last_draw_number} seq={room.last_draw_seq} size="md" className="shrink-0" />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <CurrentStage snapshot={s} />
                <RecentDraws drawn={drawnList.slice(0, -1)} max={4} />
                <p className="text-xs text-muted-foreground" data-testid="draw-count">
                  Bola {room.last_draw_seq} de 75
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      <main className={`mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-4 ${stale ? 'opacity-60' : ''}`}>
        {room.status === 'lobby' && (
          <div className="flex flex-col gap-1">
            <h1 ref={titleRef} tabIndex={-1} className="font-display text-2xl font-black outline-none" data-testid="lobby-title">
              {theme.texts.welcome(me?.name ?? '')}
            </h1>
            <p className="flex items-center gap-2 text-muted-foreground">
              <SparklesIcon aria-hidden="true" className="size-4 animate-pulse" /> Aguardando o organizador começar…
            </p>
          </div>
        )}
        {playing && (
          <h1 ref={titleRef} tabIndex={-1} className="sr-only">
            {room.name} — {me?.name}
          </h1>
        )}
        {room.status === 'paused' && room.pause_reason === 'manual' && (
          <Alert variant="info">
            <PauseIcon aria-hidden="true" />
            <AlertDescription className="text-base font-bold">Jogo pausado pelo organizador.</AlertDescription>
          </Alert>
        )}

        {room.status === 'finished' && (
          <div className="flex flex-col gap-2 text-center">
            <h1 ref={titleRef} tabIndex={-1} className="font-display text-3xl font-black outline-none">
              Partida encerrada
            </h1>
            <p className="text-muted-foreground">{thanksLine(room.theme, me?.name)}</p>
          </div>
        )}

        {winnersNow.length > 0 && (
          <WinnerAnnouncements snapshot={s} winners={winnersNow} meId={s.me.player_id} cheer={theme.texts.cheer} />
        )}
        {iWonNow && <p className="sr-only">Você ganhou!</p>}
        {excluded && (
          <Badge variant="gold" className="self-center text-sm">
            Você já ganhou — boa sorte para os outros!
          </Badge>
        )}

        {room.status === 'finished' && <WinnersSummary snapshot={s} />}

        <p className="text-center text-base font-bold" data-testid="player-name">
          {me?.name}
        </p>
        {cards}

        {playing && (
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline" className="h-auto min-h-11 max-w-full self-center py-2 text-center whitespace-normal">
                <LayoutGridIcon aria-hidden="true" /> Ver todos os números ({drawnList.length}/75)
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Números sorteados</DialogTitle>
              </DialogHeader>
              <NumberBoard drawn={drawnList} last={room.last_draw_number} size="md" />
            </DialogContent>
          </Dialog>
        )}

        {room.status !== 'finished' && (
          <section className="flex flex-col gap-2" aria-labelledby="stages-h">
            <h2 id="stages-h" className="font-display text-xl font-extrabold">
              Etapas e prêmios
            </h2>
            <StageList snapshot={s} />
          </section>
        )}
        <p className="text-center text-sm text-muted-foreground" data-testid="players-count">
          {plural(activePlayers, 'jogador', 'jogadores')} na sala · código {code}
        </p>
        {room.status === 'finished' && (
          <Button asChild size="lg" variant="outline">
            <Link to={paths.home}>Voltar ao início</Link>
          </Button>
        )}
      </main>
      {leaveDialog}
    </div>
  )
}
