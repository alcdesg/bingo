import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  FlagIcon,
  KeyRoundIcon,
  MonitorIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  RotateCcwIcon,
  ShuffleIcon,
  UserIcon,
} from 'lucide-react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import type { RoomSnapshot, SnapshotWinner } from '@/types/contracts'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { BallDisplay, LoadingScreen, NumberBoard, RecentDraws, SoundToggle, rpcErrorMessage } from '@/components/bingo'
import { api, errorCode } from '@/lib/api'
import { normalizeCode, tvLink } from '@/lib/code'
import {
  formFromSnapshot,
  hasErrors,
  isFormDirty,
  toRpcConfig,
  validateForm,
  type FormErrors,
  type RoomForm,
} from '@/lib/config'
import { bannerWinners, currentStage, drawnNumbers, nextStage } from '@/lib/game'
import { getHostKey, getViewerKey } from '@/lib/hostKeys'
import { backTarget, leaveConfirm, paths } from '@/lib/nav'
import { newRequestId, retryOnNetwork } from '@/lib/retry'
import type { PresencePayload } from '@/lib/roomChannel'
import { useBusy } from '@/hooks/useBusy'
import { useLeave } from '@/hooks/useLeave'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { useReconnectToast } from '@/hooks/useReconnectToast'
import { useRoomLookup } from '@/hooks/useRoomLookup'
import { useRoomSync, type RoomSync } from '@/hooks/useRoomSync'
import { useRoomSounds } from '@/hooks/useSound'
import { getTheme } from '@/themes/themes'
import { THEME_PRIORITY, useDocumentTheme } from '@/themes/useDocumentTheme'
import { BackButton } from './parts/BackButton'
import { ClaimHostForm } from './parts/ClaimHostForm'
import { ConfirmDialog } from './parts/ConfirmDialog'
import { CurrentStage } from './parts/CurrentStage'
import { PageShell } from './parts/PageShell'
import { PlayersList } from './parts/PlayersList'
import { RoomConfigEditor } from './parts/RoomConfigEditor'
import { HomeButton, RoomError } from './parts/RoomError'
import { RoomHeader } from './parts/RoomHeader'
import { SharePanel } from './parts/SharePanel'
import { StageList } from './parts/StageList'
import { WinnerAnnouncements, WinnerCardDialog, WinnersSummary } from './parts/winners'

export default function HostPage() {
  const code = normalizeCode(useParams().code ?? '')
  const { lookup, error, loading, reload } = useRoomLookup(code)
  const [claimedRoom, setClaimedRoom] = useState<string | null>(null)
  const roomIdForClaim = lookup?.room_id ?? null
  const onClaimed = useCallback(() => setClaimedRoom(roomIdForClaim), [roomIdForClaim])
  // Fora do painel (pedir a chave, erros), o tema vem do convite; no painel, do snapshot.
  useDocumentTheme(claimedRoom || lookup?.is_host ? null : lookup?.theme, THEME_PRIORITY.lookup)

  if (claimedRoom) return <HostPanel key={claimedRoom} roomId={claimedRoom} code={code} />
  if (loading) return <LoadingScreen message="Carregando a sala…" escape={<HomeButton />} />
  if (error || !lookup) return <RoomError code={error?.code ?? 'unknown'} onRetry={reload} />
  if (lookup.is_host) return <HostPanel key={lookup.room_id} roomId={lookup.room_id} code={code} />
  return <ClaimHost code={code} roomId={lookup.room_id} onClaimed={onClaimed} />
}

/** Não é host neste aparelho: tenta a chave guardada; senão pede a chave. */
function ClaimHost({ code, roomId, onClaimed }: { code: string; roomId: string; onClaimed: () => void }) {
  const [trying, setTrying] = useState(() => getHostKey(code) !== null)
  useEffect(() => {
    const k = getHostKey(code)
    if (!k) return
    let alive = true
    api.claimHost(code, k).then(
      () => alive && onClaimed(),
      () => alive && setTrying(false),
    )
    return () => {
      alive = false
    }
  }, [code, roomId, onClaimed])

  if (trying) return <LoadingScreen message="Conferindo a chave do organizador…" escape={<HomeButton />} />
  return (
    <PageShell title="Recuperar acesso de organizador" className="flex flex-col gap-4">
      <p className="text-muted-foreground">
        Este aparelho ainda não é organizador da sala <span className="font-mono font-bold">{code}</span>. Cole a chave
        do organizador para controlar a sala aqui.
      </p>
      <ClaimHostForm code={code} onClaimed={onClaimed} />
      <Button asChild variant="link">
        <Link to={paths.join(code)}>Sou jogador</Link>
      </Button>
    </PageShell>
  )
}

const HOST_PRESENCE: PresencePayload = { role: 'host', player_id: null, name: 'Organizador' }

type BusyKey = 'start' | 'pause' | 'resume' | 'finish' | 'save'

function HostPanel({ roomId, code }: { roomId: string; code: string }) {
  const sync = useRoomSync(roomId, { presence: HOST_PRESENCE })
  const { snapshot: s, connection } = sync
  useReconnectToast(connection)
  useRoomSounds(s, null)
  // "Editar etapas e tema" fica no histórico (?etapas): o voltar do navegador volta ao painel.
  const [params] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const editOpen = params.has('etapas')
  const [editing, setEditing] = useState<{ initial: RoomForm; form: RoomForm } | null>(null)
  if (editOpen && s && !editing) {
    const f = formFromSnapshot(s)
    setEditing({ initial: f, form: f })
  }
  if (!editOpen && editing) setEditing(null)
  useDocumentTheme(editing ? null : s?.room.theme)

  const openEdit = useCallback(
    () => navigate({ pathname: paths.host(code), search: '?etapas' }, { state: { editFromPanel: true } }),
    [navigate, code],
  )
  const fromPanel = (location.state as { editFromPanel?: boolean } | null)?.editFromPanel === true
  const closeEdit = useCallback(() => {
    // Só volta no histórico quando fomos nós que abrimos a edição a partir do painel (destino conhecido).
    if (fromPanel) navigate(-1)
    else navigate(paths.host(code), { replace: true })
  }, [fromPanel, navigate, code])

  if (sync.fatal) return <RoomError code={sync.fatal.code} />
  if (!s) {
    if (sync.lastError) return <RoomError code={sync.lastError.code} onRetry={() => void sync.refresh()} />
    return <LoadingScreen message="Carregando a sala…" escape={<HomeButton />} />
  }
  if (!s.me.is_host) return <RoomError code="not_host" />
  if (editing) {
    return (
      <EditConfig
        snapshot={s}
        sync={sync}
        initial={editing.initial}
        form={editing.form}
        setForm={(f) => setEditing({ initial: editing.initial, form: f })}
        onDone={closeEdit}
      />
    )
  }
  return <HostDashboard s={s} sync={sync} code={code} onEdit={openEdit} />
}

function EditConfig({
  snapshot,
  sync,
  initial,
  form,
  setForm,
  onDone,
}: {
  snapshot: RoomSnapshot
  sync: RoomSync
  initial: RoomForm
  form: RoomForm
  setForm: (f: RoomForm) => void
  onDone: () => void
}) {
  const [errors, setErrors] = useState<FormErrors | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const lobby = snapshot.room.status === 'lobby'
  // A tela inteira mostra o tema escolhido enquanto edita (prévia ao vivo).
  useDocumentTheme(form.config.theme, THEME_PRIORITY.preview)
  const back = backTarget('host-edit', { code: snapshot.room.code })
  const dirty = !saved && lobby && isFormDirty(initial, form)
  const { leave, dialog } = useLeave(back.to, leaveConfirm('host-edit', { dirty }), { onLeave: onDone })

  async function save() {
    const e = validateForm(form, { requireName: false })
    setErrors(e)
    if (hasErrors(e)) return void toast.error('Confira os campos destacados.')
    setBusy(true)
    try {
      await sync.mutate(() => api.updateRoomConfig(snapshot.room.id, toRpcConfig(form.config)))
      toast.success('Alterações salvas!')
      setSaved(true)
      onDone()
    } catch (err) {
      toast.error(rpcErrorMessage(errorCode(err)))
      setBusy(false)
    }
  }

  return (
    <PageShell
      title="Editar etapas e tema"
      back={{ label: back.label, onClick: leave }}
      footer={
        <div className="flex gap-2">
          <Button variant="outline" size="lg" className="flex-1" onClick={leave} disabled={busy}>
            Cancelar
          </Button>
          <Button size="lg" className="flex-1" onClick={save} disabled={busy || !lobby || sync.actionsDisabled}>
            {busy ? 'Salvando…' : 'Salvar'}
          </Button>
        </div>
      }
    >
      {!lobby && (
        <Alert variant="warning" className="mb-4">
          <AlertDescription>A partida já começou; as etapas não podem mais ser alteradas.</AlertDescription>
        </Alert>
      )}
      <RoomConfigEditor value={form} onChange={setForm} errors={errors} showName={false} disabled={busy || !lobby} />
      {dialog}
    </PageShell>
  )
}

function HostDashboard({ s, sync, code, onEdit }: { s: RoomSnapshot; sync: RoomSync; code: string; onEdit: () => void }) {
  const navigate = useNavigate()
  const desktop = useMediaQuery('(min-width: 1024px)')
  const { busy, run } = useBusy<BusyKey>()
  const [drawing, setDrawing] = useState(false)
  const [confirmFinish, setConfirmFinish] = useState(false)
  const [cardWinner, setCardWinner] = useState<SnapshotWinner | null>(null)
  const [tab, setTab] = useState('sorteio')

  const room = s.room
  const drawnList = useMemo(() => drawnNumbers(s.draws), [s.draws])
  const disabled = sync.actionsDisabled
  const activePlayers = s.players.filter((p) => p.status === 'active').length
  const winnersNow = bannerWinners(s)
  const stage = currentStage(s)
  const upcoming = nextStage(s)
  const allDrawn = room.last_draw_seq >= 75
  const viewerKey = getViewerKey(code)
  const hasHostKey = getHostKey(code) !== null
  const theme = getTheme(room.theme)
  const back = backTarget('host', { code })
  const { leave, dialog: leaveDialog } = useLeave(back.to, leaveConfirm('host', { status: room.status }))

  const action = (key: BusyKey, fn: () => Promise<unknown>, ok?: string) =>
    run(key, async () => {
      try {
        await sync.mutate(fn)
        if (ok) toast.success(ok)
      } catch (err) {
        const c = errorCode(err)
        if (c === 'stale_seq' || c === 'invalid_state') toast.warning(rpcErrorMessage(c))
        else toast.error(rpcErrorMessage(c))
      }
    })

  async function draw() {
    if (drawing) return
    setDrawing(true)
    // Um request_id por toque; as novas tentativas (rede) reutilizam o mesmo id e seq.
    const requestId = newRequestId()
    const expected = room.last_draw_seq
    try {
      await sync.mutate(() => retryOnNetwork(() => api.drawNext(room.id, requestId, expected)))
    } catch (err) {
      const c = errorCode(err)
      if (c === 'stale_seq') toast.warning(rpcErrorMessage(c))
      else toast.error(rpcErrorMessage(c))
    } finally {
      // Proteção contra toque duplo: reabilita 600 ms depois da resposta.
      setTimeout(() => setDrawing(false), 600)
    }
  }

  const offlineHint = disabled && (
    <p className="text-center text-sm font-bold text-destructive" data-testid="actions-disabled">
      Sem conexão — aguarde para sortear.
    </p>
  )

  const actions = (
    <div className="flex flex-col gap-2" data-testid="host-actions">
      {offlineHint}
      {room.status === 'lobby' && (
        <>
          {activePlayers === 0 && (
            <p className="text-center text-sm text-muted-foreground">Espere pelo menos 1 jogador entrar.</p>
          )}
          <Button
            size="xl"
            className="w-full"
            disabled={disabled || busy !== null || activePlayers === 0}
            onClick={() => action('start', () => api.startGame(room.id))}
          >
            <PlayIcon aria-hidden="true" /> {busy === 'start' ? 'Começando…' : 'Começar partida'}
          </Button>
          <Button variant="outline" className="w-full" disabled={disabled || busy !== null} onClick={onEdit}>
            <PencilIcon aria-hidden="true" /> Editar etapas e tema
          </Button>
        </>
      )}
      {room.status === 'running' && (
        <>
          {allDrawn ? (
            <Alert variant="info">
              <AlertDescription>
                {rpcErrorMessage('no_numbers_left')}
                {room.manual_marking && ' Os jogadores ainda podem marcar; encerre a partida quando quiser.'}
              </AlertDescription>
            </Alert>
          ) : (
            <Button size="xl" className="w-full" disabled={disabled || drawing || busy !== null} onClick={draw}>
              <ShuffleIcon aria-hidden="true" /> {drawing ? 'Sorteando…' : 'Sortear próximo número'}
            </Button>
          )}
          <div className="flex gap-3">
            <Button
              variant="outline"
              className="flex-1"
              disabled={disabled || drawing || busy !== null}
              onClick={() => action('pause', () => api.pauseGame(room.id))}
            >
              <PauseIcon aria-hidden="true" /> {busy === 'pause' ? 'Pausando…' : 'Pausar'}
            </Button>
            <Button
              variant="ghost"
              className="flex-1 text-destructive"
              disabled={disabled || drawing || busy !== null}
              onClick={() => setConfirmFinish(true)}
            >
              <FlagIcon aria-hidden="true" /> Encerrar
            </Button>
          </div>
        </>
      )}
      {room.status === 'paused' && (
        <>
          {room.pause_reason === 'stage_won' && stage?.status === 'completed' && (
            <p className="text-center text-sm text-muted-foreground">
              {upcoming ? `A próxima etapa começa: ${upcoming.pattern_name}` : 'Última etapa concluída'}
            </p>
          )}
          <Button
            size="xl"
            className="w-full"
            disabled={disabled || busy !== null}
            onClick={() => action('resume', () => api.resumeGame(room.id))}
          >
            <PlayIcon aria-hidden="true" />{' '}
            {busy === 'resume' ? 'Retomando…' : room.pause_reason === 'stage_won' ? 'Continuar' : 'Retomar sorteio'}
          </Button>
          <Button
            variant="ghost"
            className="w-full text-destructive"
            disabled={disabled || busy !== null}
            onClick={() => setConfirmFinish(true)}
          >
            <FlagIcon aria-hidden="true" /> Encerrar partida
          </Button>
        </>
      )}
      {room.status === 'finished' && (
        <>
          <Button size="lg" className="w-full" onClick={() => navigate(paths.create, { state: { form: formFromSnapshot(s) } })}>
            <RotateCcwIcon aria-hidden="true" /> Nova partida com a mesma configuração
          </Button>
          <Button asChild variant="outline" className="w-full">
            <Link to={paths.home}>Voltar ao início</Link>
          </Button>
        </>
      )}
    </div>
  )

  const drawArea = (
    <div className="flex flex-col gap-4">
      {room.status === 'paused' && room.pause_reason === 'manual' && (
        <Alert variant="info">
          <PauseIcon aria-hidden="true" />
          <AlertTitle>Partida pausada.</AlertTitle>
          <AlertDescription>Os jogadores estão vendo que o jogo parou.</AlertDescription>
        </Alert>
      )}
      {winnersNow.length > 0 && (
        <WinnerAnnouncements snapshot={s} winners={winnersNow} showCardButton cheer={theme.texts.cheer} />
      )}
      {room.status === 'finished' && (
        <div className="flex flex-col gap-1 text-center">
          <p className="font-display text-3xl font-black">Partida encerrada</p>
          <p className="text-muted-foreground">
            {drawnList.length} bolas sorteadas. {theme.texts.farewell ?? 'Obrigado por jogar!'}
          </p>
        </div>
      )}
      {room.status !== 'finished' && !desktop && <CurrentStage snapshot={s} size="md" />}
      <div className="flex flex-col items-center gap-2">
        <BallDisplay number={room.last_draw_number} seq={room.last_draw_seq} size="lg" />
        <p className="font-bold" data-testid="host-draw-count">
          Bola {room.last_draw_seq} de 75
        </p>
      </div>
      {drawnList.length > 1 && (
        <div className="flex flex-col items-center gap-1">
          <p className="text-sm text-muted-foreground">Anteriores</p>
          <RecentDraws drawn={drawnList.slice(0, -1)} max={5} />
        </div>
      )}
      {desktop && actions}
      <NumberBoard drawn={drawnList} last={room.last_draw_number} size={desktop ? 'md' : 'sm'} />
      {room.status === 'finished' && <WinnersSummary snapshot={s} onShowCard={setCardWinner} />}
    </div>
  )

  // A chave fica neste aparelho: dá para ver de novo (e copiar) a qualquer momento.
  const keyLink = hasHostKey ? (
    <Button asChild variant="link">
      <Link to={paths.hostKey(code)} state={{ from: 'panel' }}>
        <KeyRoundIcon aria-hidden="true" /> Ver chave do organizador
      </Link>
    </Button>
  ) : null

  const lobbyArea = (
    <div className="flex flex-col gap-4">
      <SharePanel room={room} disabled={disabled} compact={!desktop} />
      {!desktop && <PlayersList snapshot={s} onlineIds={sync.onlinePlayerIds} mutate={sync.mutate} disabled={disabled} />}
      <div className="flex flex-col items-center gap-1">
        <Button asChild variant="link" className="h-auto min-h-11 max-w-full text-center whitespace-normal">
          <Link to={paths.join(code)}>
            <UserIcon aria-hidden="true" /> Jogar também neste aparelho
          </Link>
        </Button>
        {keyLink}
      </div>
    </div>
  )

  const main = room.status === 'lobby' ? lobbyArea : drawArea

  const stagesBlock = (
    <section className="flex flex-col gap-2" aria-labelledby="host-stages">
      <h2 id="host-stages" className="font-display text-xl font-extrabold">
        Etapas
      </h2>
      <StageList snapshot={s} />
    </section>
  )

  const header = (
    <RoomHeader
      room={room}
      connection={sync.connection}
      showCode
      back={<BackButton label={back.label} onClick={leave} />}
      right={
        <>
          <SoundToggle />
          {viewerKey && desktop ? (
            <Button asChild variant="outline" size="sm">
              <a href={tvLink(code, viewerKey)} target="_blank" rel="noreferrer">
                <MonitorIcon aria-hidden="true" /> TV ↗
              </a>
            </Button>
          ) : null}
        </>
      }
    />
  )

  const finishDialog = (
    <ConfirmDialog
      open={confirmFinish}
      onOpenChange={setConfirmFinish}
      title="Encerrar a partida?"
      description="Ninguém mais poderá ganhar. Isso não pode ser desfeito."
      confirmLabel={busy === 'finish' ? 'Encerrando…' : 'Encerrar partida'}
      destructive
      busy={busy === 'finish'}
      onConfirm={() =>
        void action('finish', () => api.finishGame(room.id)).then(() => setConfirmFinish(false))
      }
    />
  )
  const cardDialog = <WinnerCardDialog snapshot={s} winner={cardWinner} onOpenChange={(o) => !o && setCardWinner(null)} />

  if (desktop) {
    return (
      <div className="flex min-h-svh flex-col" aria-busy={sync.stale || undefined}>
        {header}
        <h1 className="sr-only">Painel do organizador — {room.name}</h1>
        <main
          className={`mx-auto grid w-full max-w-7xl flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)] gap-6 px-6 py-6 ${sync.stale ? 'opacity-60' : ''}`}
        >
          <div className="flex flex-col gap-5">
            {room.status !== 'lobby' && room.status !== 'finished' && (
              <Card>
                <CardContent>
                  <CurrentStage snapshot={s} size="md" />
                </CardContent>
              </Card>
            )}
            {stagesBlock}
            {room.status !== 'lobby' && <SharePanel room={room} disabled={disabled} compact />}
            {room.status !== 'lobby' && keyLink}
          </div>
          <div className="flex flex-col gap-4">
            {room.status === 'lobby' && actions}
            {main}
          </div>
          <div className="flex flex-col gap-5">
            <PlayersList snapshot={s} onlineIds={sync.onlinePlayerIds} mutate={sync.mutate} disabled={disabled} />
            {s.winners.length > 0 && room.status !== 'finished' && (
              <WinnersSummary snapshot={s} onShowCard={setCardWinner} />
            )}
          </div>
        </main>
        {finishDialog}
        {cardDialog}
        {leaveDialog}
      </div>
    )
  }

  return (
    <div className="flex min-h-svh flex-col" aria-busy={sync.stale || undefined}>
      {header}
      <h1 className="sr-only">Painel do organizador — {room.name}</h1>
      <main className={`mx-auto w-full max-w-md flex-1 px-4 py-3 ${sync.stale ? 'opacity-60' : ''}`}>
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="w-full">
            <TabsTrigger value="sorteio">{room.status === 'lobby' ? 'Sala' : 'Sorteio'}</TabsTrigger>
            <TabsTrigger value="jogadores">Jogadores</TabsTrigger>
            <TabsTrigger value="etapas">Etapas</TabsTrigger>
            {room.status !== 'lobby' && <TabsTrigger value="compartilhar">Convite</TabsTrigger>}
          </TabsList>
          <TabsContent value="sorteio">{main}</TabsContent>
          <TabsContent value="jogadores">
            <PlayersList snapshot={s} onlineIds={sync.onlinePlayerIds} mutate={sync.mutate} disabled={disabled} />
          </TabsContent>
          <TabsContent value="etapas" className="flex flex-col gap-4">
            {stagesBlock}
            {s.winners.length > 0 && <WinnersSummary snapshot={s} onShowCard={setCardWinner} />}
          </TabsContent>
          {room.status !== 'lobby' && (
            <TabsContent value="compartilhar" className="flex flex-col gap-2">
              <SharePanel room={room} disabled={disabled} compact />
              {keyLink}
            </TabsContent>
          )}
        </Tabs>
      </main>
      <div className="sticky bottom-0 z-30 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto max-w-md px-4 py-3">{actions}</div>
      </div>
      {finishDialog}
      {cardDialog}
      {leaveDialog}
    </div>
  )
}
