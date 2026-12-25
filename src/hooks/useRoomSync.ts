/**
 * Sincronização da sala (docs/architecture.md §7 e §7.1).
 *
 * - O snapshot vive SÓ em memória (estado React); nada vai para storage.
 * - Guarda de versão: nunca troca por um snapshot de versão menor.
 * - Refetch coalescido (≤ 1 em voo + 1 pendente) disparado por: campainha do
 *   Realtime com versão maior, (re)SUBSCRIBED, 'online', aba visível, a cada
 *   20 s e depois de toda mutação bem-sucedida (sem UI otimista).
 */
import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react'
import type { ConnectionState, MarkCellResult, RoomSnapshot } from '@/types/contracts'
import { api, RpcError, toRpcError } from '@/lib/api'
import { acquireRoomChannel, type PresenceEntry, type PresencePayload, type RoomChannelHandle } from '@/lib/roomChannel'
import {
  computeConnection,
  computeStale,
  createCoalescedFetcher,
  isNewerVersion,
  keepNewerMarks,
  patchCardMarks,
  pickSnapshot,
  type CoalescedFetcher,
} from '@/lib/syncCore'
import { useOnline } from './useOnline'

export const POLL_INTERVAL_MS = 20_000
/**
 * In the lobby the safety poll runs faster: removing a player is only possible
 * there, and RLS (correctly) stops the realtime doorbell from reaching the
 * player who was just removed, so the poll is how they learn about it.
 */
export const LOBBY_POLL_INTERVAL_MS = 5_000

/**
 * Depois de uma leitura que falhou (rede), tenta de novo logo — sem esperar o
 * poll de segurança (até ~25 s). Esperas crescentes, com teto.
 */
export const ERROR_RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 5_000] as const

/** Erros que encerram a tela (não adianta tentar de novo sozinho). */
const FATAL_CODES = new Set(['not_member', 'player_removed', 'room_not_found', 'not_authenticated'])

export interface RoomSync {
  snapshot: RoomSnapshot | null
  /** Erro definitivo (ex.: player_removed, not_member). */
  fatal: RpcError | null
  /** Último erro de leitura (rede etc.), null se o último fetch deu certo. */
  lastError: RpcError | null
  connection: ConnectionState
  /** Dados podem estar desatualizados (sem rede ou último fetch falhou). */
  stale: boolean
  /** Ações devem ficar desabilitadas (sem conexão confiável com o banco). */
  actionsDisabled: boolean
  /** Quem está com a sala aberta agora (presença). */
  presence: PresenceEntry[]
  onlinePlayerIds: ReadonlySet<string>
  refresh(): Promise<void>
  /** Executa uma RPC e, se der certo, refaz o snapshot antes de devolver. */
  mutate<T>(fn: () => Promise<T>): Promise<T>
  /**
   * Aplica a resposta de `mark_cell` (estado do banco) à cartela no snapshot,
   * sem mexer na versão; se a versão da sala subiu, refaz o snapshot.
   */
  applyMarkResult(result: MarkCellResult): void
}

export interface UseRoomSyncOptions {
  presence?: PresencePayload | null
  /** Para testes: substitui a leitura do snapshot. */
  fetchSnapshot?: (roomId: string) => Promise<RoomSnapshot>
  /** Para testes: desliga o Realtime. */
  realtime?: boolean
}

interface State {
  roomId: string | null
  snapshot: RoomSnapshot | null
  fatal: RpcError | null
  lastError: RpcError | null
  lastFetchOk: boolean | null
  channelStatus: string | null
  presence: PresenceEntry[]
  everLive: boolean
}

type Action =
  | { type: 'reset'; roomId: string | null }
  | { type: 'snapshot'; roomId: string; snapshot: RoomSnapshot; keepMarks?: boolean }
  | { type: 'mark'; roomId: string; cardId: string; markedMask: number }
  | { type: 'error'; roomId: string; error: RpcError }
  | { type: 'channel'; roomId: string; status: string }
  | { type: 'presence'; roomId: string; entries: PresenceEntry[] }

function initial(roomId: string | null): State {
  return {
    roomId,
    snapshot: null,
    fatal: null,
    lastError: null,
    lastFetchOk: null,
    channelStatus: null,
    presence: [],
    everLive: false,
  }
}

function withLive(s: State): State {
  const live = s.lastFetchOk === true && s.channelStatus === 'SUBSCRIBED'
  return live && !s.everLive ? { ...s, everLive: true } : s
}

function reducer(state: State, action: Action): State {
  if (action.type === 'reset') return initial(action.roomId)
  if (action.roomId !== state.roomId) return state // resposta de outra sala: ignora
  switch (action.type) {
    case 'snapshot': {
      // Leitura que começou antes de uma marcação já confirmada: as marcações
      // que valem são as devolvidas pelo mark_cell (mais novas que a leitura).
      const incoming = action.keepMarks ? keepNewerMarks(state.snapshot, action.snapshot) : action.snapshot
      return withLive({
        ...state,
        snapshot: pickSnapshot(state.snapshot, incoming),
        lastFetchOk: true,
        lastError: null,
      })
    }
    case 'mark':
      return state.snapshot
        ? { ...state, snapshot: patchCardMarks(state.snapshot, action.cardId, action.markedMask) }
        : state
    case 'error':
      return {
        ...state,
        lastFetchOk: false,
        lastError: action.error,
        fatal: FATAL_CODES.has(action.error.code) ? action.error : state.fatal,
      }
    case 'channel':
      return withLive({ ...state, channelStatus: action.status })
    case 'presence':
      return { ...state, presence: action.entries }
  }
}

export function useRoomSync(roomId: string | null, opts: UseRoomSyncOptions = {}): RoomSync {
  const { presence: presencePayload = null, fetchSnapshot = api.getRoomState, realtime = true } = opts
  const online = useOnline()
  const [state, dispatch] = useReducer(reducer, roomId, initial)
  // Sala mudou: começa do zero (ajuste de estado durante a renderização).
  if (state.roomId !== roomId) dispatch({ type: 'reset', roomId })

  const versionRef = useRef<number | null>(null)
  /** Conta as marcações aplicadas; uma leitura iniciada antes de uma delas não as desfaz. */
  const markEpochRef = useRef(0)
  const fetcherRef = useRef<CoalescedFetcher | null>(null)
  const handleRef = useRef<RoomChannelHandle | null>(null)
  const fetchRef = useRef(fetchSnapshot)
  useEffect(() => {
    fetchRef.current = fetchSnapshot
  })
  useEffect(() => {
    versionRef.current = state.snapshot?.version ?? null
  }, [state.snapshot])

  useEffect(() => {
    versionRef.current = null
    if (!roomId) return

    let lobby = false
    let lastPoll = Date.now()
    let failures = 0
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let disposed = false
    const clearRetry = () => {
      if (retryTimer !== null) clearTimeout(retryTimer)
      retryTimer = null
    }
    const fetcher = createCoalescedFetcher(
      async () => {
        const epoch = markEpochRef.current
        const snapshot = await fetchRef.current(roomId)
        return { snapshot, epoch }
      },
      {
      onResult: ({ snapshot, epoch }) => {
        failures = 0
        clearRetry()
        lobby = snapshot.room.status === 'lobby'
        if (versionRef.current === null || snapshot.version > versionRef.current) versionRef.current = snapshot.version
        dispatch({ type: 'snapshot', roomId, snapshot, keepMarks: epoch !== markEpochRef.current })
      },
      onError: (err) => {
        const error = toRpcError(err)
        dispatch({ type: 'error', roomId, error })
        if (disposed || FATAL_CODES.has(error.code) || retryTimer !== null) return
        const delay = ERROR_RETRY_DELAYS_MS[Math.min(failures, ERROR_RETRY_DELAYS_MS.length - 1)]
        failures++
        retryTimer = setTimeout(() => {
          retryTimer = null
          if (!disposed) void fetcher.request()
        }, delay)
      },
      },
    )
    fetcherRef.current = fetcher
    void fetcher.request()

    let handle: RoomChannelHandle | null = null
    if (realtime) {
      handle = acquireRoomChannel(roomId, {
        onStatus: (status) => {
          dispatch({ type: 'channel', roomId, status })
          if (status === 'SUBSCRIBED') void fetcher.request()
        },
        onVersion: (v) => {
          if (isNewerVersion(versionRef.current, v)) void fetcher.request()
        },
        onPresence: (entries) => dispatch({ type: 'presence', roomId, entries }),
      })
      handleRef.current = handle
    } else {
      dispatch({ type: 'channel', roomId, status: 'SUBSCRIBED' })
    }

    const poll = setInterval(() => {
      const now = Date.now()
      if (now - lastPoll >= (lobby ? LOBBY_POLL_INTERVAL_MS : POLL_INTERVAL_MS)) {
        lastPoll = now
        void fetcher.request()
      }
    }, LOBBY_POLL_INTERVAL_MS)
    const onOnline = () => void fetcher.request()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void fetcher.request()
    }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      disposed = true
      clearRetry()
      fetcher.dispose()
      if (fetcherRef.current === fetcher) fetcherRef.current = null
      clearInterval(poll)
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisible)
      handle?.release()
      if (handleRef.current === handle) handleRef.current = null
    }
  }, [roomId, realtime])

  // Presença: o que este aparelho anuncia (refeito a cada (re)assinatura).
  const presenceJson = JSON.stringify(presencePayload)
  const channelStatus = state.channelStatus
  useEffect(() => {
    const payload = JSON.parse(presenceJson) as PresencePayload | null
    handleRef.current?.track(payload)
  }, [presenceJson, roomId, channelStatus])

  const connection = computeConnection({
    online,
    channelStatus: state.channelStatus,
    lastFetchOk: state.lastFetchOk,
    everLive: state.everLive,
  })
  const stale = computeStale(online, state.lastFetchOk)

  const refresh = useCallback(() => fetcherRef.current?.request() ?? Promise.resolve(), [])
  const mutate = useCallback(async <T,>(fn: () => Promise<T>): Promise<T> => {
    try {
      const result = await fn()
      await (fetcherRef.current?.request() ?? Promise.resolve())
      return result
    } catch (err) {
      const e = toRpcError(err)
      // O estado mudou no servidor: atualiza a tela além de mostrar o erro.
      if (e.code !== 'network') void fetcherRef.current?.request()
      throw e
    }
  }, [])

  const applyMarkResult = useCallback(
    (result: MarkCellResult) => {
      if (!roomId) return
      markEpochRef.current += 1
      dispatch({ type: 'mark', roomId, cardId: result.card_id, markedMask: result.marked_mask })
      if (versionRef.current !== null && result.version > versionRef.current) void fetcherRef.current?.request()
    },
    [roomId],
  )

  const presence = state.presence
  const onlinePlayerIds = useMemo(
    () => new Set(presence.map((p) => p.player_id).filter((id): id is string => Boolean(id))),
    [presence],
  )

  return {
    snapshot: state.snapshot,
    fatal: state.fatal,
    lastError: state.lastError,
    connection,
    stale,
    actionsDisabled: !state.snapshot || stale || connection === 'offline',
    presence,
    onlinePlayerIds,
    refresh,
    mutate,
    applyMarkResult,
  }
}
