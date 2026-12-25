/**
 * Partes puras da sincronização (docs/architecture.md §7): guarda de versão,
 * agendador de refetch coalescido e cálculo do estado da conexão.
 */
import type { ConnectionState, RoomSnapshot, SnapshotCard } from '@/types/contracts'

/** Snapshot novo só substitui o atual se `version >= atual` (§7.3). */
export function acceptSnapshot<T extends { version: number }>(current: T | null, incoming: T): boolean {
  return current === null || incoming.version >= current.version
}

/** Aplica a guarda de versão: devolve o snapshot que deve ficar. */
export function pickSnapshot<T extends { version: number }>(current: T | null, incoming: T): T {
  return acceptSnapshot(current, incoming) ? incoming : (current as T)
}

/** Campainha do Realtime: só refaz o snapshot quando a versão anunciada é maior. */
export function isNewerVersion(current: number | null, announced: unknown): boolean {
  const v = typeof announced === 'string' ? Number(announced) : announced
  if (typeof v !== 'number' || !Number.isFinite(v)) return true // sem versão legível: melhor conferir
  return current === null || v > current
}

export interface CoalescedFetcher {
  /** Pede um refetch. Resolve quando um fetch iniciado depois deste pedido termina. */
  request(): Promise<void>
  /** Há requisição em voo? */
  inFlight(): boolean
  /** Há uma requisição pendente (agendada para depois da em voo)? */
  hasPending(): boolean
  /** Ignora resultados futuros. */
  dispose(): void
}

/**
 * No máximo 1 requisição em voo + 1 pendente. Pedidos feitos enquanto há uma
 * em voo viram (todos juntos) uma única requisição seguinte.
 */
export function createCoalescedFetcher<T>(
  fetcher: () => Promise<T>,
  handlers: { onResult: (value: T) => void; onError: (err: unknown) => void },
): CoalescedFetcher {
  let inflight: Promise<void> | null = null
  let queued: Promise<void> | null = null
  let disposed = false

  const run = (): Promise<void> => {
    const p = (async () => {
      try {
        const value = await fetcher()
        if (!disposed) handlers.onResult(value)
      } catch (err) {
        if (!disposed) handlers.onError(err)
      }
    })().finally(() => {
      if (inflight === p) inflight = null
    })
    inflight = p
    return p
  }

  return {
    request() {
      if (disposed) return Promise.resolve()
      if (!inflight) return run()
      if (!queued) {
        queued = inflight.then(() => {
          queued = null
          return disposed ? undefined : run()
        })
      }
      return queued
    },
    inFlight: () => inflight !== null,
    hasPending: () => queued !== null,
    dispose() {
      disposed = true
    },
  }
}

export interface ConnectionInputs {
  /** navigator.onLine */
  online: boolean
  /** Último status do canal Realtime (SUBSCRIBED, CHANNEL_ERROR, …) ou null antes de assinar. */
  channelStatus: string | null
  /** Resultado do último fetch do snapshot: null = ainda nenhum. */
  lastFetchOk: boolean | null
  /** Já esteve "ao vivo" alguma vez nesta montagem. */
  everLive: boolean
}

export function computeConnection({ online, channelStatus, lastFetchOk, everLive }: ConnectionInputs): ConnectionState {
  const subscribed = channelStatus === 'SUBSCRIBED'
  if (!online) return 'offline'
  if (lastFetchOk === false && !subscribed) return 'offline'
  if (subscribed && lastFetchOk === true) return 'live'
  return everLive ? 'reconnecting' : 'connecting'
}

/** Dados exibidos podem estar desatualizados (último fetch falhou ou sem rede). */
export function computeStale(online: boolean, lastFetchOk: boolean | null): boolean {
  return !online || lastFetchOk === false
}

function withMask(cards: SnapshotCard[], cardId: string, markedMask: number): SnapshotCard[] {
  return cards.some((c) => c.id === cardId)
    ? cards.map((c) => (c.id === cardId ? { ...c, marked_mask: markedMask } : c))
    : cards
}

/**
 * Aplica o `marked_mask` devolvido pelo `mark_cell` (estado do banco) a uma
 * cartela do snapshot. Não mexe na versão (marcar não muda a versão da sala).
 */
export function patchCardMarks(s: RoomSnapshot, cardId: string, markedMask: number): RoomSnapshot {
  const my = withMask(s.my_cards, cardId, markedMask)
  const won = withMask(s.winner_cards, cardId, markedMask)
  if (my === s.my_cards && won === s.winner_cards) return s
  return { ...s, my_cards: my, winner_cards: won }
}

/**
 * Snapshot lido ANTES de uma marcação confirmada: mantém o `marked_mask` das
 * minhas cartelas que já está na tela (veio do `mark_cell`, mais novo).
 */
export function keepNewerMarks(current: RoomSnapshot | null, incoming: RoomSnapshot): RoomSnapshot {
  if (!current) return incoming
  let out = incoming
  for (const c of current.my_cards) out = patchCardMarks(out, c.id, c.marked_mask)
  return out
}
