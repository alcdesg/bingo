import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeftIcon, MaximizeIcon, MonitorXIcon, Volume2Icon } from 'lucide-react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import type { RoomLookup, RoomSnapshot } from '@/types/contracts'
import { Button } from '@/components/ui/button'
import {
  BallDisplay,
  BingoCard,
  ConnectionBadge,
  ErrorScreen,
  LoadingScreen,
  Logo,
  NumberBoard,
  QrCode,
  RecentDraws,
  SoundToggle,
  StatusPill,
  WinnerBanner,
} from '@/components/bingo'
import { api, RpcError, toRpcError } from '@/lib/api'
import { inviteLink, normalizeCode, normalizeKey } from '@/lib/code'
import { bannerWinners, displayMarks, drawnNumbers, plural, winnerView } from '@/lib/game'
import { backTarget } from '@/lib/nav'
import { finishTitle, getTheme } from '@/themes/themes'
import { ThemeRibbon } from '@/themes/ThemeRibbon'
import { THEME_PRIORITY, useDocumentTheme } from '@/themes/useDocumentTheme'
import type { PresencePayload } from '@/lib/roomChannel'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { useRoomLookup } from '@/hooks/useRoomLookup'
import { useRoomSync } from '@/hooks/useRoomSync'
import { useRoomSounds, useSoundControls } from '@/hooks/useSound'
import { CurrentStage } from './parts/CurrentStage'
import { HomeButton, RoomError } from './parts/RoomError'
import { TieLabel } from './parts/winners'

export default function TvPage() {
  const code = normalizeCode(useParams().code ?? '')
  const [params] = useSearchParams()
  const key = params.get('k')
  const { lookup, error, loading, reload } = useRoomLookup(code)
  useDocumentTheme(lookup?.theme, THEME_PRIORITY.lookup)

  if (loading) return <LoadingScreen message="Carregando a sala…" escape={<HomeButton />} />
  if (error || !lookup) return <RoomError code={error?.code ?? 'unknown'} onRetry={reload} />
  if (lookup.is_host || lookup.is_viewer) return <TvScreen key={lookup.room_id} roomId={lookup.room_id} lookup={lookup} />
  if (!key) {
    return (
      <ErrorScreen
        icon={<MonitorXIcon />}
        title="Link da TV incompleto"
        message="Peça ao organizador o link da TV (ele está em Compartilhar → Abrir na TV)."
        action={<HomeButton />}
      />
    )
  }
  return <JoinViewer lookup={lookup} viewerKey={normalizeKey(key)} />
}

function JoinViewer({ lookup, viewerKey }: { lookup: RoomLookup; viewerKey: string }) {
  const [state, setState] = useState<{ ok: boolean; error: RpcError | null; tick: number } | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let alive = true
    api.joinAsViewer(lookup.code, viewerKey).then(
      () => alive && setState({ ok: true, error: null, tick }),
      (err: unknown) => alive && setState({ ok: false, error: toRpcError(err), tick }),
    )
    return () => {
      alive = false
    }
  }, [lookup.code, viewerKey, tick])

  if (!state || state.tick !== tick) return <LoadingScreen message="Conectando a TV…" escape={<HomeButton />} />
  if (state.error) return <RoomError code={state.error.code} onRetry={() => setTick((t) => t + 1)} />
  return <TvScreen roomId={lookup.room_id} lookup={lookup} />
}

const VIEWER_PRESENCE: PresencePayload = { role: 'viewer', player_id: null, name: 'TV' }
const HOST_PRESENCE: PresencePayload = { role: 'host', player_id: null, name: 'Organizador (TV)' }

/** Tela acordada (Wake Lock) enquanto a TV está aberta, quando o navegador permite. */
function useWakeLock() {
  useEffect(() => {
    let lock: { release(): Promise<void> } | null = null
    const nav = navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }
    const request = () => {
      if (document.visibilityState !== 'visible' || !nav.wakeLock) return
      nav.wakeLock.request('screen').then(
        (l) => (lock = l),
        () => {},
      )
    }
    request()
    document.addEventListener('visibilitychange', request)
    return () => {
      document.removeEventListener('visibilitychange', request)
      void lock?.release().catch(() => {})
    }
  }, [])
}

/** Esconde o cursor após 3 s e o botão de tela cheia após 5 s sem mexer o mouse. */
function useIdle() {
  const [idle, setIdle] = useState<{ cursor: boolean; button: boolean }>({ cursor: false, button: false })
  useEffect(() => {
    let t1: ReturnType<typeof setTimeout>
    let t2: ReturnType<typeof setTimeout>
    const arm = () => {
      clearTimeout(t1)
      clearTimeout(t2)
      t1 = setTimeout(() => setIdle((s) => ({ ...s, cursor: true })), 3000)
      t2 = setTimeout(() => setIdle((s) => ({ ...s, button: true })), 5000)
    }
    const wake = () => {
      setIdle({ cursor: false, button: false })
      arm()
    }
    arm()
    window.addEventListener('pointermove', wake)
    window.addEventListener('keydown', wake)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
      window.removeEventListener('pointermove', wake)
      window.removeEventListener('keydown', wake)
    }
  }, [])
  return idle
}

function TvScreen({ roomId, lookup }: { roomId: string; lookup: RoomLookup }) {
  const sync = useRoomSync(roomId, { presence: lookup.is_host ? HOST_PRESENCE : VIEWER_PRESENCE })
  const { snapshot: s } = sync
  useWakeLock()
  const idle = useIdle()
  useRoomSounds(s, null)
  useDocumentTheme(s?.room.theme)
  const sound = useSoundControls()
  // "Ativar som" some um instante depois de liberar o áudio (o próprio toque
  // libera, então o botão não pode sumir no meio do clique).
  const [askSound, setAskSound] = useState(true)
  const locked = sound.status === 'locked'
  useEffect(() => {
    const t = setTimeout(() => setAskSound(locked), locked ? 0 : 700)
    return () => clearTimeout(t)
  }, [locked])

  if (sync.fatal) return <RoomError code={sync.fatal.code} />
  if (!s) {
    if (sync.lastError) return <RoomError code={sync.lastError.code} onRetry={() => void sync.refresh()} />
    return <LoadingScreen message="Carregando a sala…" escape={<HomeButton />} />
  }

  const exit = backTarget('tv', { code: s.room.code, isHost: lookup.is_host })
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    else void document.documentElement.requestFullscreen?.().catch(() => {})
  }

  return (
    <div className={`theme-surface relative flex h-svh flex-col overflow-hidden ${idle.cursor ? 'cursor-none' : ''}`}>
      <h1 className="sr-only">Modo TV — {s.room.name}</h1>
      <TvBody s={s} onlineCount={sync.onlinePlayerIds.size} />
      <footer className="flex items-center gap-4 border-t bg-card px-6 py-2 text-xl">
        <StatusPill status={s.room.status} pauseReason={s.room.pause_reason} />
        <span className="font-bold" data-testid="tv-players">
          {plural(s.players.filter((p) => p.status === 'active').length, 'jogador', 'jogadores')} ·{' '}
          {plural(sync.onlinePlayerIds.size, 'conectado', 'conectados')}
        </span>
        <span className="flex-1" />
        {sync.connection !== 'live' && (
          <span className="font-bold text-gold-foreground">
            {sync.connection === 'offline' ? 'Sem conexão — os dados podem estar desatualizados' : 'Reconectando…'}
          </span>
        )}
        {/* Sair da TV e Tela cheia: somem junto com o cursor (TV limpa) e voltam ao mexer o mouse/teclado. */}
        <div
          className={`flex items-center gap-2 transition-opacity ${idle.button ? 'pointer-events-none opacity-0' : ''}`}
          aria-hidden={idle.button || undefined}
        >
          <Button asChild variant="outline" size="sm">
            <Link to={exit.to} tabIndex={idle.button ? -1 : undefined}>
              <ChevronLeftIcon aria-hidden="true" /> {exit.label}
            </Link>
          </Button>
          <Button variant="outline" size="sm" onClick={fullscreen} tabIndex={idle.button ? -1 : undefined}>
            <MaximizeIcon aria-hidden="true" /> Tela cheia
          </Button>
        </div>
        <ConnectionBadge state={sync.connection} />
        <SoundToggle size="icon" />
      </footer>
      {askSound && sound.status !== 'unavailable' && !sound.muted && (
        <Button
          size="lg"
          variant="festive"
          className="absolute bottom-20 left-1/2 z-50 -translate-x-1/2 shadow-lg"
          data-testid="tv-enable-sound"
          onClick={sound.unlock}
        >
          <Volume2Icon aria-hidden="true" /> Ativar som
        </Button>
      )}
    </div>
  )
}

function TvBody({ s, onlineCount }: { s: RoomSnapshot; onlineCount: number }) {
  const room = s.room
  const drawnList = useMemo(() => drawnNumbers(s.draws), [s.draws])
  const link = inviteLink(room.code)
  const active = s.players.filter((p) => p.status === 'active')
  const bigScreen = useMediaQuery('(min-width: 1600px)')
  const theme = getTheme(room.theme)

  const top = (
    <header className="flex flex-col border-b bg-background/85">
      <ThemeRibbon />
      <div className="flex items-center gap-6 px-6 py-3">
      <Logo size="md" showText={false} />
      <p className="min-w-0 flex-1 truncate font-display text-4xl font-black">
        {room.name}
        {theme.decor.emoji && (
          <span aria-hidden="true" className="ml-3">
            {theme.decor.emoji}
          </span>
        )}
      </p>
      {room.status !== 'lobby' && (
        <>
          <p className="text-2xl">
            Entre: <span className="font-mono text-4xl font-black tracking-widest">{room.code}</span>
          </p>
          <QrCode value={link} size={96} alt="QR code do convite" />
        </>
      )}
      </div>
    </header>
  )

  if (room.status === 'lobby') {
    return (
      <>
        {top}
        <main className="grid min-h-0 flex-1 grid-cols-2 gap-8 px-10 py-6">
          <div className="flex flex-col items-center justify-center gap-4">
            <QrCode value={link} size={320} alt="QR code do convite" />
            <p className="text-3xl font-bold">Aponte a câmera para entrar</p>
            <p className="font-mono text-7xl font-black tracking-[0.2em]" data-testid="tv-code">
              {room.code}
            </p>
          </div>
          <div className="flex min-h-0 flex-col gap-4">
            <p className="font-display text-4xl font-black">
              {active.length === 0 ? theme.texts.waiting : `${plural(active.length, 'jogador', 'jogadores')} na sala`}
            </p>
            <ul className="columns-2 gap-6 text-3xl font-bold xl:columns-3">
              {active.slice(0, 30).map((p) => (
                <li key={p.id} className="truncate py-1">
                  <span aria-hidden="true" className="mr-2">
                    {theme.decor.emoji || '•'}
                  </span>
                  {p.name}
                </li>
              ))}
            </ul>
            <span className="sr-only">{onlineCount} conectados</span>
          </div>
        </main>
      </>
    )
  }

  if (room.status === 'finished') {
    return (
      <>
        {top}
        <main className="flex min-h-0 flex-1 flex-col items-center gap-6 overflow-hidden px-10 py-6">
          <p className="text-center font-display text-7xl font-black text-festive">{finishTitle(room.theme)}</p>
          <div className="grid w-full max-w-6xl grid-cols-2 gap-x-10 gap-y-4">
            {s.stages.map((st) => {
              const ws = s.winners.filter((w) => w.stage_id === st.id)
              return (
                <div key={st.id} className="flex flex-col gap-1">
                  <p className="text-3xl font-black">
                    {st.position}. {st.pattern_name} <span className="font-normal text-muted-foreground">— {st.prize}</span>
                  </p>
                  <p className="text-2xl">{ws.length ? ws.map((w) => w.player_name).join(', ') : 'Sem ganhador'}</p>
                </div>
              )
            })}
          </div>
        </main>
      </>
    )
  }

  return (
    <>
      {top}
      <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] gap-8 px-8 py-4">
        <div className="flex min-h-0 flex-col items-center justify-center gap-4">
          <BallDisplay number={room.last_draw_number} seq={room.last_draw_seq} size="xl" className="size-[max(14rem,min(54vh,40vw))]" />
          <p className="text-4xl font-bold" data-testid="tv-draw-count">
            Bola {room.last_draw_seq} de 75
          </p>
        </div>
        <div className="flex min-h-0 flex-col justify-center gap-6">
          <CurrentStage snapshot={s} size="lg" />
          {drawnList.length > 1 && (
            <div className="flex items-center gap-4">
              <p className="text-2xl text-muted-foreground">Últimos:</p>
              <RecentDraws drawn={drawnList.slice(0, -1)} max={5} />
            </div>
          )}
          <NumberBoard drawn={drawnList} last={room.last_draw_number} size={bigScreen ? 'lg' : 'md'} />
        </div>
      </main>
      {room.status === 'paused' && room.pause_reason === 'manual' && (
        <p className="bg-accent py-2 text-center text-3xl font-bold">Jogo pausado</p>
      )}
      <WinnersOverlay s={s} />
    </>
  )
}

/** Anúncio de ganhadores: banner grande + cartela vencedora, alternando a cada 6 s. */
function WinnersOverlay({ s }: { s: RoomSnapshot }) {
  const winners = bannerWinners(s)
  const [index, setIndex] = useState(0)
  const count = winners.length
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(() => {
    if (count <= 1) return
    timer.current = setInterval(() => setIndex((i) => i + 1), 6000)
    return () => {
      if (timer.current) clearInterval(timer.current)
    }
  }, [count])
  const drawn = useMemo(() => new Set(drawnNumbers(s.draws)), [s.draws])
  if (count === 0 || s.room.status !== 'paused') return null
  const w = winners[index % count]
  const v = winnerView(s, w)
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center gap-10 bg-background/92 px-10" data-testid="tv-winner">
      <div className="flex max-w-2xl flex-1 flex-col items-center gap-4">
        <WinnerBanner
          playerName={w.player_name}
          prize={v.stage?.prize ?? ''}
          patternName={v.stage?.pattern_name ?? ''}
          cardNo={w.card_no}
          tieSize={w.tie_size}
          size="lg"
          cheer={getTheme(s.room.theme).texts.cheer}
        />
        <TieLabel w={w} />
        {count > 1 && (
          <p className="text-2xl text-muted-foreground">
            Ganhador {(index % count) + 1} de {count}
          </p>
        )}
      </div>
      {v.card && (
        <BingoCard
          numbers={v.card.numbers}
          drawn={drawn}
          winningMask={v.winningMask}
          markedMask={displayMarks(s, v.card)}
          cardNo={v.card.card_no}
          size="lg"
          className="max-w-lg"
        />
      )}
    </div>
  )
}
