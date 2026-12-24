/**
 * Canal privado `room:<room_id>` compartilhado por todos os componentes da
 * mesma sala (contagem de referências). Ele faz duas coisas:
 *  - campainha: `postgres_changes` UPDATE em public.rooms (id=eq.<id>) → versão;
 *  - presença: quem está com a sala aberta (informativo, nunca regra).
 *
 * O supabase-js devolve o canal existente para o mesmo tópico, e um canal que
 * está saindo não aceita novos `.on()`; por isso o canal é único por sala e a
 * liberação é adiada um pouco (remontagens rápidas reaproveitam o canal).
 */
import type { RealtimeChannel } from '@supabase/supabase-js'
import { currentUserId, requireClient } from './supabase'

export interface PresencePayload {
  role: 'host' | 'player' | 'viewer'
  player_id: string | null
  name: string | null
}

export interface PresenceEntry extends PresencePayload {
  key: string
}

export interface RoomChannelListener {
  onStatus(status: string): void
  onVersion(version: unknown): void
  onPresence(entries: PresenceEntry[]): void
}

interface Entry {
  roomId: string
  channel: RealtimeChannel | null
  status: string | null
  statusSince: number
  listeners: Set<RoomChannelListener>
  presence: PresenceEntry[]
  tracked: PresencePayload | null
  releaseTimer: ReturnType<typeof setTimeout> | null
  watchdog: ReturnType<typeof setInterval> | null
  generation: number
}

const entries = new Map<string, Entry>()
const RELEASE_DELAY_MS = 1500
const WATCHDOG_MS = 5000
const STUCK_MS = 30_000

function readPresence(ch: RealtimeChannel): PresenceEntry[] {
  const state = ch.presenceState<PresencePayload>()
  const out: PresenceEntry[] = []
  for (const [key, metas] of Object.entries(state)) {
    const m = metas[0]
    if (m) out.push({ key, role: m.role, player_id: m.player_id ?? null, name: m.name ?? null })
  }
  return out
}

function setStatus(e: Entry, status: string) {
  if (e.status !== status) e.statusSince = Date.now()
  e.status = status
  for (const l of e.listeners) l.onStatus(status)
}

async function connect(e: Entry) {
  const gen = ++e.generation
  const client = requireClient()
  try {
    await client.realtime.setAuth()
  } catch {
    // segue: o canal informa o erro e a rede de segurança (polling) cobre
  }
  if (gen !== e.generation || !entries.has(e.roomId)) return
  const key = currentUserId() ?? `anon-${Math.random().toString(36).slice(2)}`
  const ch = client.channel(`room:${e.roomId}`, { config: { private: true, presence: { key } } })
  e.channel = ch
  ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'rooms', filter: `id=eq.${e.roomId}` }, (p) => {
    const version = (p.new as { version?: unknown } | null)?.version
    for (const l of e.listeners) l.onVersion(version)
  })
  ch.on('presence', { event: 'sync' }, () => {
    e.presence = readPresence(ch)
    for (const l of e.listeners) l.onPresence(e.presence)
  })
  ch.subscribe((status) => {
    if (gen !== e.generation) return
    setStatus(e, status)
    if (status === 'SUBSCRIBED' && e.tracked) void ch.track(e.tracked)
  })
}

async function teardown(e: Entry) {
  const ch = e.channel
  e.channel = null
  e.generation++
  if (ch) {
    const client = requireClient()
    try {
      await client.removeChannel(ch)
    } catch {
      // ignorado
    }
    // Sem resposta do servidor (offline) o canal pode continuar na lista do
    // cliente; tira à força para que um novo canal do mesmo tópico seja criado.
    if (client.realtime.getChannels().includes(ch)) {
      ch.teardown()
      ;(client.realtime as unknown as { _remove(c: RealtimeChannel): void })._remove(ch)
    }
  }
}

/** Recria o canal se ficou muito tempo sem SUBSCRIBED (com internet). */
function startWatchdog(e: Entry) {
  e.watchdog = setInterval(() => {
    const online = typeof navigator === 'undefined' || navigator.onLine
    if (!online || e.status === 'SUBSCRIBED') return
    if (Date.now() - e.statusSince < STUCK_MS) return
    e.statusSince = Date.now()
    void teardown(e).then(() => {
      if (entries.get(e.roomId) === e) void connect(e)
    })
  }, WATCHDOG_MS)
}

export interface RoomChannelHandle {
  track(payload: PresencePayload | null): void
  release(): void
}

export function acquireRoomChannel(roomId: string, listener: RoomChannelListener): RoomChannelHandle {
  let e = entries.get(roomId)
  if (!e) {
    e = {
      roomId,
      channel: null,
      status: null,
      statusSince: Date.now(),
      listeners: new Set(),
      presence: [],
      tracked: null,
      releaseTimer: null,
      watchdog: null,
      generation: 0,
    }
    entries.set(roomId, e)
    void connect(e)
    startWatchdog(e)
  }
  const entry = e
  if (entry.releaseTimer) {
    clearTimeout(entry.releaseTimer)
    entry.releaseTimer = null
  }
  entry.listeners.add(listener)
  if (entry.status) listener.onStatus(entry.status)
  if (entry.presence.length) listener.onPresence(entry.presence)

  let released = false
  return {
    track(payload) {
      if (released) return
      const same = JSON.stringify(payload) === JSON.stringify(entry.tracked)
      entry.tracked = payload
      if (same || !entry.channel || entry.status !== 'SUBSCRIBED') return
      if (payload) void entry.channel.track(payload)
      else void entry.channel.untrack()
    },
    release() {
      if (released) return
      released = true
      entry.listeners.delete(listener)
      if (entry.listeners.size > 0) return
      entry.releaseTimer = setTimeout(() => {
        if (entry.listeners.size > 0) return
        entries.delete(roomId)
        if (entry.watchdog) clearInterval(entry.watchdog)
        void teardown(entry)
      }, RELEASE_DELAY_MS)
    },
  }
}
