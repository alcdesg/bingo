/**
 * Shared helpers for the integration suites (Agente 05 — QA).
 *
 * Everything here talks to the REAL local Supabase stack:
 *  - game actions go through supabase-js RPCs, exactly like the browser client;
 *  - direct Postgres access (`db`) is used ONLY for audit/verification queries.
 *
 * Environment (CI sets these; local defaults below):
 *   SUPABASE_URL | VITE_SUPABASE_URL            default http://127.0.0.1:54321
 *   SUPABASE_ANON_KEY | VITE_SUPABASE_ANON_KEY  default local publishable key
 *   SUPABASE_DB_URL | ENGINE_PG_URL             default postgresql://postgres:postgres@127.0.0.1:54322/postgres
 *
 * Tests never reset the database: every test creates its own fresh rooms, so the
 * suites can run while other people use the same local stack.
 */
import { randomUUID } from 'node:crypto'
import { createClient, type RealtimeChannel, type Session, type SupabaseClient } from '@supabase/supabase-js'
import pg from 'pg'
import { markedMask, matches } from '../../src/engine'
import type {
  CreateRoomResult,
  DrawResult,
  MarkCellResult,
  RoomConfig,
  RoomSnapshot,
  StageConfig,
} from '../../src/types/contracts'

export const SUPABASE_URL =
  process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? 'http://127.0.0.1:54321'
export const SUPABASE_ANON_KEY =
  process.env.SUPABASE_ANON_KEY ??
  process.env.VITE_SUPABASE_ANON_KEY ??
  'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH'
export const DB_URL =
  process.env.SUPABASE_DB_URL ??
  process.env.ENGINE_PG_URL ??
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres'

export const uuid = (): string => randomUUID()
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------

const clients = new Set<SupabaseClient>()

/** A fresh supabase-js client with no persisted session (one per "device"). */
export function newClient(): SupabaseClient {
  const c = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) },
    realtime: { params: { eventsPerSecond: 50 } },
  })
  clients.add(c)
  return c
}

export interface User {
  client: SupabaseClient
  uid: string
  session: Session
}

/** Signs a new anonymous user in (retries transient network errors). */
export async function signIn(): Promise<User> {
  let lastErr: unknown
  for (let attempt = 0; attempt < 4; attempt++) {
    const client = newClient()
    const { data, error } = await client.auth.signInAnonymously()
    if (!error && data.user && data.session) {
      await client.realtime.setAuth(data.session.access_token)
      return { client, uid: data.user.id, session: data.session }
    }
    lastErr = error
    await sleep(250 * (attempt + 1))
  }
  throw new Error(`signInAnonymously failed: ${String((lastErr as Error | undefined)?.message ?? lastErr)}`)
}

export async function signInMany(n: number): Promise<User[]> {
  return Promise.all(Array.from({ length: n }, () => signIn()))
}

/** A client restored from an existing session (simulates a page refresh). */
export async function restoreSession(session: Session): Promise<User> {
  const client = newClient()
  const { data, error } = await client.auth.setSession({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  })
  if (error || !data.user || !data.session) throw new Error(`setSession failed: ${error?.message}`)
  await client.realtime.setAuth(data.session.access_token)
  return { client, uid: data.user.id, session: data.session }
}

/** Removes every channel and closes every realtime socket opened by the tests. */
export async function cleanupClients(): Promise<void> {
  const all = [...clients]
  clients.clear()
  await Promise.all(
    all.map(async (c) => {
      try {
        await c.removeAllChannels()
      } catch {
        /* ignore */
      }
      try {
        c.realtime.disconnect()
      } catch {
        /* ignore */
      }
    }),
  )
}

// ---------------------------------------------------------------------------
// RPC
// ---------------------------------------------------------------------------

export class RpcError extends Error {
  /** Business code (message of the Postgres exception), e.g. 'not_host'. */
  code: string
  /** SQLSTATE / PostgREST code, e.g. 'P0001', '42501', 'PGRST202'. */
  pgCode: string | undefined
  constructor(fn: string, code: string, pgCode: string | undefined) {
    super(`${fn} → ${code}${pgCode ? ` (${pgCode})` : ''}`)
    this.name = 'RpcError'
    this.code = code
    this.pgCode = pgCode
  }
}

/** Calls an RPC and returns its data; throws RpcError with the business code. */
export async function rpc<T = unknown>(
  c: SupabaseClient | User,
  fn: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const client = 'client' in c ? c.client : c
  const { data, error } = await client.rpc(fn, args)
  if (error) throw new RpcError(fn, error.message, error.code)
  return data as T
}

/** Calls an RPC that is expected to fail and returns the error (or null on success). */
export async function rpcError(
  c: SupabaseClient | User,
  fn: string,
  args: Record<string, unknown> = {},
): Promise<RpcError | null> {
  try {
    await rpc(c, fn, args)
    return null
  } catch (e) {
    if (e instanceof RpcError) return e
    throw e
  }
}

/** Business error code of a call expected to fail ('OK' when it succeeded). */
export async function errCode(
  c: SupabaseClient | User,
  fn: string,
  args: Record<string, unknown> = {},
): Promise<string> {
  const e = await rpcError(c, fn, args)
  return e ? e.code : 'OK'
}

// ---------------------------------------------------------------------------
// Config builders and game actions
// ---------------------------------------------------------------------------

export function stage(overrides: Partial<StageConfig> = {}): StageConfig {
  return {
    pattern_key: 'line_h',
    pattern_name: '',
    custom_mask: null,
    prize: 'Prêmio',
    winners_quota: 1,
    allow_repeat_winner: false,
    tie_rule: 'all',
    ...overrides,
  }
}

export function config(overrides: Partial<RoomConfig> = {}): RoomConfig {
  return {
    cards_per_player: 1,
    allow_late_join: false,
    auto_pause_on_win: false,
    manual_marking: false,
    stages: [stage()],
    ...overrides,
  }
}

export interface Room extends CreateRoomResult {
  host: User
}

export async function createRoom(host: User, cfg: RoomConfig = config(), name = 'Sala de teste'): Promise<Room> {
  const r = await rpc<CreateRoomResult>(host, 'create_room', { p_name: name, p_config: cfg })
  return { ...r, host }
}

export interface Player extends User {
  playerId: string
}

export async function joinAll(code: string, users: User[], prefix = 'Jogador'): Promise<Player[]> {
  const res = await Promise.all(
    users.map((u, i) =>
      rpc<{ room_id: string; player_id: string }>(u, 'join_room', { p_code: code, p_name: `${prefix} ${i + 1}` }),
    ),
  )
  return users.map((u, i) => ({ ...u, playerId: res[i].player_id }))
}

export function draw(host: User, roomId: string, expectedSeq: number, requestId: string = uuid()): Promise<DrawResult> {
  return rpc<DrawResult>(host, 'draw_next', {
    p_room_id: roomId,
    p_request_id: requestId,
    p_expected_seq: expectedSeq,
  })
}

export function state(u: User, roomId: string): Promise<RoomSnapshot> {
  return rpc<RoomSnapshot>(u, 'get_room_state', { p_room_id: roomId })
}

/**
 * Draws until the room stops running or `maxDraws` is reached. When the room is
 * auto-paused it resumes it (if `resume`), so a whole game can be played.
 * Returns the draw results in order.
 */
export async function playGame(
  host: User,
  roomId: string,
  opts: { maxDraws?: number; resume?: boolean; onDraw?: (d: DrawResult) => Promise<void> | void } = {},
): Promise<DrawResult[]> {
  const maxDraws = opts.maxDraws ?? 75
  const out: DrawResult[] = []
  const start = await state(host, roomId)
  let seq = start.room.last_draw_seq
  if (start.room.status === 'paused' && opts.resume !== false) {
    let st: string = start.room.status
    while (st === 'paused') st = (await rpc<{ status: string }>(host, 'resume_game', { p_room_id: roomId })).status
    if (st !== 'running') return out
  }
  while (out.length < maxDraws && seq < 75) {
    const d = await draw(host, roomId, seq)
    out.push(d)
    seq = d.seq
    if (opts.onDraw) await opts.onDraw(d)
    if (d.room_status === 'finished') break
    let status: string = d.room_status
    while (status === 'paused' && opts.resume !== false) {
      const r = await rpc<{ status: string }>(host, 'resume_game', { p_room_id: roomId })
      status = r.status
    }
    if (status === 'finished') break
    if (status !== 'running') break
  }
  return out
}

// ---------------------------------------------------------------------------
// Direct DB access (audit/verification only)
// ---------------------------------------------------------------------------

let pool: pg.Pool | null = null

export function db(): pg.Pool {
  if (!pool) pool = new pg.Pool({ connectionString: DB_URL, max: 6 })
  return pool
}

export async function q<T extends pg.QueryResultRow = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const r = await db().query<T>(sql, params)
  return r.rows
}

export async function closeDb(): Promise<void> {
  if (pool) {
    const p = pool
    pool = null
    await p.end()
  }
}

/** Fails fast with a clear message if the stack is not reachable. */
export async function assertStackUp(): Promise<void> {
  const rows = await q<{ ok: boolean }>(
    `select to_regclass('public.rooms') is not null and to_regprocedure('public.draw_next(uuid,uuid,integer)') is not null as ok`,
  )
  if (!rows[0]?.ok) throw new Error(`DB at ${DB_URL} does not have the Bingo schema (public.rooms / draw_next)`)
  const res = await fetch(`${SUPABASE_URL}/auth/v1/health`, { headers: { apikey: SUPABASE_ANON_KEY } })
  if (!res.ok) throw new Error(`Supabase auth not healthy at ${SUPABASE_URL}: HTTP ${res.status}`)
}

export async function roomVersion(roomId: string): Promise<number> {
  const r = await q<{ version: string }>('select version from public.rooms where id = $1', [roomId])
  return Number(r[0].version)
}

// ---------------------------------------------------------------------------
// Winner verification
// ---------------------------------------------------------------------------

interface DbStage {
  id: string
  position: number
  masks: number[]
  winners_quota: number
  allow_repeat_winner: boolean
  tie_rule: 'all' | 'random'
  status: string
}
interface DbWinner {
  id: string
  stage_id: string
  player_id: string
  card_id: string
  draw_seq: number
  tie_size: number
  selection: 'auto' | 'tie_random'
}
interface DbCard {
  id: string
  player_id: string
  card_no: number
  numbers: number[]
}

/**
 * SQL re-check: every winner card satisfies the stage masks with the draws up to
 * its draw_seq (engine.matches). Returns the ids of winners that fail.
 */
export async function sqlInvalidWinners(roomId: string): Promise<string[]> {
  const rows = await q<{ id: string; ok: boolean }>(
    `select w.id,
            engine.matches(engine.marked_mask(c.numbers,
              array(select d.number from public.draws d
                    where d.room_id = w.room_id and d.seq <= w.draw_seq)), s.masks) as ok
       from public.winners w
       join public.cards c on c.id = w.card_id and c.room_id = w.room_id and c.player_id = w.player_id
       join public.stages s on s.id = w.stage_id and s.room_id = w.room_id
      where w.room_id = $1`,
    [roomId],
  )
  const total = await q<{ n: number }>('select count(*)::int n from public.winners where room_id = $1', [roomId])
  if (rows.length !== total[0].n) throw new Error('winner rows whose card/stage/player do not join consistently')
  return rows.filter((r) => !r.ok).map((r) => r.id)
}

/**
 * TS-engine re-check from a member snapshot (what any client could verify):
 *  - the winner card is in winner_cards and completes an alternative at draw_seq;
 *  - it was NOT already complete at draw_seq-1, unless the stage was activated
 *    (or the player joined) after draw draw_seq-1 — then the stage could not
 *    have been evaluated for that player at draw_seq-1.
 * Returns human-readable problems (empty = OK).
 */
export function snapshotWinnerProblems(s: RoomSnapshot): string[] {
  const problems: string[] = []
  const cards = new Map(s.winner_cards.map((c) => [c.id, c]))
  const stages = new Map(s.stages.map((st) => [st.id, st]))
  const players = new Map(s.players.map((p) => [p.id, p]))
  const drawsBySeq = new Map(s.draws.map((d) => [d.seq, d]))
  for (const w of s.winners) {
    const card = cards.get(w.card_id)
    const st = stages.get(w.stage_id)
    if (!card || !st) {
      problems.push(`winner ${w.id}: card or stage missing from snapshot`)
      continue
    }
    if (card.player_id !== w.player_id) problems.push(`winner ${w.id}: card belongs to another player`)
    const upTo = (n: number) => s.draws.filter((d) => d.seq <= n).map((d) => d.number)
    if (!matches(markedMask(card.numbers, upTo(w.draw_seq)), st.masks)) {
      problems.push(`winner ${w.id}: card ${card.card_no} NOT complete at seq ${w.draw_seq}`)
    }
    if (w.draw_seq > 1) {
      const prev = drawsBySeq.get(w.draw_seq - 1)
      const activated = st.activated_at ? Date.parse(st.activated_at) : 0
      const joined = players.get(w.player_id)?.joined_at
      const evaluatedBefore =
        prev !== undefined &&
        activated < Date.parse(prev.drawn_at) &&
        (joined === undefined || Date.parse(joined) < Date.parse(prev.drawn_at))
      if (evaluatedBefore && matches(markedMask(card.numbers, upTo(w.draw_seq - 1)), st.masks)) {
        problems.push(`winner ${w.id}: card ${card.card_no} was already complete at seq ${w.draw_seq - 1} (late detection)`)
      }
    }
  }
  return problems
}

export interface SimulationResult {
  /** Expected winners keyed `${stage_id}|${player_id}`. */
  expected: Map<string, { card_id: string; draw_seq: number; tie_size: number; selection: string }>
  /** Seq at which the simulation finished the game (null if never). */
  finishedAt: number | null
  /** Stage ids the simulation completed. */
  completedStages: Set<string>
  /** Problems with random tie-breaks or rule violations (empty = OK). */
  problems: string[]
  /** Number of random tie-breaks seen. */
  randomTies: number
  /** Number of ties (more than one candidate on the same draw) seen. */
  ties: number
}

/**
 * Independent re-implementation of the stage rules (docs/rules.md §3), replaying
 * the room's draws with the TS engine. Random tie-breaks cannot be predicted,
 * so for those it checks that the DB picked exactly `slots` of the computed
 * candidates and that the audit_log 'tie_break' entry lists all of them.
 * Valid only for rooms without late joins and where the host resumed every
 * pause before the next draw (as playGame does).
 */
export async function simulateRoom(roomId: string): Promise<SimulationResult> {
  const stages = await q<DbStage>(
    `select id, position, masks, winners_quota, allow_repeat_winner, tie_rule, status
       from public.stages where room_id = $1 order by position`,
    [roomId],
  )
  const draws = await q<{ seq: number; number: number }>(
    'select seq, number from public.draws where room_id = $1 order by seq',
    [roomId],
  )
  const cards = await q<DbCard>(
    `select c.id, c.player_id, c.card_no, c.numbers
       from public.cards c join public.players p on p.id = c.player_id
      where c.room_id = $1 and p.status = 'active' order by c.card_no`,
    [roomId],
  )
  const dbWinners = await q<DbWinner>(
    'select id, stage_id, player_id, card_id, draw_seq, tie_size, selection from public.winners where room_id = $1',
    [roomId],
  )
  const ties = await q<{ details: { stage_id: string; draw_seq: number; slots: number; candidates: { player_id: string }[]; selected: { player_id: string }[] } }>(
    `select details from public.audit_log where room_id = $1 and action = 'tie_break' order by id`,
    [roomId],
  )

  const byPlayer = new Map<string, DbCard[]>()
  for (const c of cards) {
    const list = byPlayer.get(c.player_id) ?? []
    list.push(c)
    byPlayer.set(c.player_id, list)
  }

  const res: SimulationResult = {
    expected: new Map(),
    finishedAt: null,
    completedStages: new Set(),
    problems: [],
    randomTies: 0,
    ties: 0,
  }
  const wonAny = new Set<string>()
  const stageWinners = new Map<string, Set<string>>(stages.map((s) => [s.id, new Set<string>()]))
  let idx = 0

  // Players that can still win stage `st` (docs/rules.md §3.4 "etapa esgotada").
  const eligibleLeft = (st: DbStage, repeat: boolean): number => {
    const won = stageWinners.get(st.id)!
    let n = 0
    for (const playerId of byPlayer.keys()) {
      if (won.has(playerId)) continue
      if (!repeat && wonAny.has(playerId)) continue
      n++
    }
    return n
  }

  const evaluate = (st: DbStage, seq: number): number => {
    const won = stageWinners.get(st.id)!
    const slots = st.winners_quota - won.size
    if (slots <= 0) {
      res.completedStages.add(st.id)
      return 0
    }
    // "Quem já ganhou não concorre" is lifted when EVERY active player (with a
    // card) already won some stage (docs/rules.md §3.1 exception).
    const repeat = st.allow_repeat_winner || [...byPlayer.keys()].every((id) => wonAny.has(id))
    const drawn = draws.filter((d) => d.seq <= seq).map((d) => d.number)
    const candidates: { player_id: string; card: DbCard }[] = []
    for (const [playerId, list] of byPlayer) {
      if (won.has(playerId)) continue
      if (!repeat && wonAny.has(playerId)) continue
      const card = list.find((c) => matches(markedMask(c.numbers, drawn), st.masks)) // lowest card_no
      if (card) candidates.push({ player_id: playerId, card })
    }
    const n = candidates.length
    if (n === 0) {
      if (won.size > 0 && eligibleLeft(st, repeat) === 0) res.completedStages.add(st.id)
      return 0
    }
    if (n > 1) res.ties++
    let chosen: typeof candidates
    let selection: string
    if (n <= slots || st.tie_rule === 'all') {
      chosen = candidates
      selection = 'auto'
    } else {
      res.randomTies++
      selection = 'tie_random'
      const actual = dbWinners.filter((w) => w.stage_id === st.id && w.draw_seq === seq)
      const candIds = new Set(candidates.map((c) => c.player_id))
      if (actual.length !== slots) res.problems.push(`stage ${st.position} seq ${seq}: random tie picked ${actual.length}, expected ${slots}`)
      if (!actual.every((w) => candIds.has(w.player_id))) res.problems.push(`stage ${st.position} seq ${seq}: random tie picked a non-candidate`)
      const audit = ties.find((t) => t.details.stage_id === st.id && t.details.draw_seq === seq)
      if (!audit) res.problems.push(`stage ${st.position} seq ${seq}: no tie_break audit entry`)
      else {
        const auditCands = new Set(audit.details.candidates.map((c) => c.player_id))
        const auditSel = new Set(audit.details.selected.map((c) => c.player_id))
        if (auditCands.size !== candIds.size || ![...candIds].every((id) => auditCands.has(id)))
          res.problems.push(`stage ${st.position} seq ${seq}: tie_break audit candidates differ from computed candidates`)
        if (auditSel.size !== actual.length || !actual.every((w) => auditSel.has(w.player_id)))
          res.problems.push(`stage ${st.position} seq ${seq}: tie_break audit 'selected' differs from winners`)
        if (audit.details.slots !== slots) res.problems.push(`stage ${st.position} seq ${seq}: audit slots ${audit.details.slots} ≠ ${slots}`)
      }
      const ids = new Set(actual.map((w) => w.player_id))
      chosen = candidates.filter((c) => ids.has(c.player_id))
    }
    for (const c of chosen) {
      won.add(c.player_id)
      wonAny.add(c.player_id)
      res.expected.set(`${st.id}|${c.player_id}`, { card_id: c.card.id, draw_seq: seq, tie_size: n, selection })
    }
    if (won.size >= st.winners_quota || eligibleLeft(st, repeat) === 0) res.completedStages.add(st.id)
    return chosen.length
  }

  for (const d of draws) {
    if (res.finishedAt !== null) {
      res.problems.push(`draw seq ${d.seq} happened after the game finished at seq ${res.finishedAt}`)
      break
    }
    // advance(): evaluate current stage; while it is completed, activate the next
    // one and evaluate it with the same draws (auto-pause + resume is equivalent).
    for (;;) {
      const st = stages[idx]
      if (!res.completedStages.has(st.id)) evaluate(st, d.seq)
      if (!res.completedStages.has(st.id)) break
      if (idx === stages.length - 1) {
        res.finishedAt = d.seq
        break
      }
      idx++
    }
  }
  return res
}

/** Compares simulateRoom() expectations with the winners table. */
export async function simulationMismatches(roomId: string, sim: SimulationResult): Promise<string[]> {
  const dbWinners = await q<DbWinner>(
    'select id, stage_id, player_id, card_id, draw_seq, tie_size, selection from public.winners where room_id = $1',
    [roomId],
  )
  const out: string[] = [...sim.problems]
  const seen = new Set<string>()
  for (const w of dbWinners) {
    const key = `${w.stage_id}|${w.player_id}`
    seen.add(key)
    const e = sim.expected.get(key)
    if (!e) {
      out.push(`unexpected winner ${key} at seq ${w.draw_seq}`)
      continue
    }
    if (e.card_id !== w.card_id || e.draw_seq !== w.draw_seq || e.tie_size !== w.tie_size || e.selection !== w.selection) {
      out.push(`winner ${key}: db ${JSON.stringify([w.card_id, w.draw_seq, w.tie_size, w.selection])} ≠ sim ${JSON.stringify([e.card_id, e.draw_seq, e.tie_size, e.selection])}`)
    }
  }
  for (const key of sim.expected.keys()) if (!seen.has(key)) out.push(`missing winner ${key}`)
  return out
}

// ---------------------------------------------------------------------------
// Realtime
// ---------------------------------------------------------------------------

export interface Subscription {
  channel: RealtimeChannel
  status: string
  error?: string
  /** rooms UPDATE payloads (new row) in arrival order. */
  events: { version: number; last_draw_seq: number; status: string; raw: Record<string, unknown> }[]
}

/**
 * Subscribes to `room:<id>` (private by default) with postgres_changes UPDATE on
 * rooms filtered by id, like useRoomSync. Resolves on SUBSCRIBED, CHANNEL_ERROR,
 * TIMED_OUT or after `timeoutMs`.
 */
export function subscribeRoom(
  u: User,
  roomId: string,
  opts: { private?: boolean; topic?: string; presence?: boolean; timeoutMs?: number } = {},
): Promise<Subscription> {
  const topic = opts.topic ?? `room:${roomId}`
  const channel = u.client.channel(topic, {
    config: { private: opts.private ?? true, ...(opts.presence ? { presence: { key: u.uid } } : {}) },
  })
  const sub: Subscription = { channel, status: 'PENDING', events: [] }
  channel.on(
    'postgres_changes',
    { event: 'UPDATE', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` },
    (payload) => {
      const n = payload.new as Record<string, unknown>
      sub.events.push({ version: Number(n.version), last_draw_seq: Number(n.last_draw_seq), status: String(n.status), raw: n })
    },
  )
  if (opts.presence) channel.on('presence', { event: 'sync' }, () => {})
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      sub.status = 'TIMEOUT'
      resolve(sub)
    }, opts.timeoutMs ?? 15000)
    channel.subscribe((status, err) => {
      if (status === 'SUBSCRIBED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        if (sub.status === 'PENDING' || sub.status === 'TIMEOUT') {
          clearTimeout(timer)
          sub.status = status
          sub.error = err?.message
          resolve(sub)
        }
      }
    })
  })
}

/** Waits until `pred()` is true or the timeout elapses; returns the final value of pred(). */
export async function waitFor(pred: () => boolean | Promise<boolean>, timeoutMs = 8000, stepMs = 50): Promise<boolean> {
  const end = Date.now() + timeoutMs
  for (;;) {
    if (await pred()) return true
    if (Date.now() > end) return false
    await sleep(stepMs)
  }
}

/**
 * SUBSCRIBED can arrive slightly before postgres_changes is wired up
 * server-side. Repeats a probe mutation (supplied by the caller) until one of
 * its events is observed, so startup latency is not counted as event loss.
 */
export async function warmUp(sub: Subscription, mutate: () => Promise<unknown>, timeoutMs = 10000): Promise<boolean> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const before = sub.events.length
    await mutate()
    if (await waitFor(() => sub.events.length > before, 1500)) return true
  }
  return false
}

// ---------------------------------------------------------------------------
// Manual marking + stage timeline (Fase C, 25/12 — migration 20261225000100)
// ---------------------------------------------------------------------------

/** mark_cell RPC (manual marking). */
export function markCell(u: User, cardId: string, index: number, marked = true): Promise<MarkCellResult> {
  return rpc<MarkCellResult>(u, 'mark_cell', { p_card_id: cardId, p_index: index, p_marked: marked })
}

/** Cards of a room read straight from the DB (verification only). */
export async function dbCards(roomId: string): Promise<(DbCard & { marked_mask: number })[]> {
  return q<DbCard & { marked_mask: number }>(
    'select id, player_id, card_no, numbers, marked_mask from public.cards where room_id = $1 order by card_no',
    [roomId],
  )
}

/** Drawn numbers in order (verification only). */
export async function dbDraws(roomId: string): Promise<number[]> {
  const r = await q<{ number: number }>('select number from public.draws where room_id = $1 order by seq', [roomId])
  return r.map((x) => x.number)
}

/** First seq (1-based) at which `numbers` completes one of `masks` under `draws`, or null. */
export function firstMatchSeq(numbers: readonly number[], masks: readonly number[], draws: readonly number[]): number | null {
  for (let i = 1; i <= draws.length; i++) if (matches(markedMask(numbers, draws.slice(0, i)), masks)) return i
  return null
}

/**
 * Stage timeline invariants, from the stages table and the audit log:
 *  - stages progress strictly in position order (completed prefix, ≤ 1 active, rest pending);
 *  - each completed stage has exactly one `stage_completed` audit entry with a valid reason,
 *    and was activated no earlier than the previous one was completed;
 *  - every winner was recorded while its stage was active: activation draw_seq ≤ winner
 *    draw_seq ≤ completion draw_seq, and created_at ≥ activated_at. (winners.created_at is
 *    clock_timestamp() while stages.completed_at is now() — same transaction — so the upper
 *    bound is checked by draw_seq only.)
 */
export async function stageTimelineProblems(roomId: string): Promise<string[]> {
  const out: string[] = []
  const stages = await q<{ id: string; position: number; status: string; activated_at: Date | null; completed_at: Date | null; winners_quota: number }>(
    'select id, position, status, activated_at, completed_at, winners_quota from public.stages where room_id = $1 order by position',
    [roomId],
  )
  const audit = await q<{ action: string; details: Record<string, unknown> }>(
    `select action, details from public.audit_log where room_id = $1
        and action in ('stage_activated', 'stage_completed') order by id`,
    [roomId],
  )
  const winners = await q<{ id: string; stage_id: string; draw_seq: number; created_at: Date }>(
    'select id, stage_id, draw_seq, created_at from public.winners where room_id = $1',
    [roomId],
  )
  const order = stages.map((s) => `${s.status},`).join('')
  if (!/^(completed,)*(active,)?(pending,)*$/.test(order)) out.push(`stage statuses out of order: ${order}`)
  let prevCompletedSeq = 0
  let prevCompletedAt: Date | null = null
  for (const s of stages) {
    const act = audit.filter((a) => a.action === 'stage_activated' && a.details.stage_id === s.id)
    const comp = audit.filter((a) => a.action === 'stage_completed' && a.details.stage_id === s.id)
    const actSeq = s.position === 1 ? 0 : act.length === 1 ? Number(act[0].details.draw_seq) : null
    if (s.status !== 'pending' && actSeq === null) out.push(`stage ${s.position}: ${act.length} stage_activated entries`)
    if (s.status === 'completed') {
      if (comp.length !== 1) out.push(`stage ${s.position}: ${comp.length} stage_completed entries`)
      else if (!['quota_reached', 'no_eligible_players'].includes(String(comp[0].details.reason)))
        out.push(`stage ${s.position}: stage_completed reason ${String(comp[0].details.reason)}`)
    } else if (comp.length > 0) out.push(`stage ${s.position} is ${s.status} but has stage_completed audit`)
    if (actSeq !== null && s.position > 1 && actSeq < prevCompletedSeq) out.push(`stage ${s.position} activated at seq ${actSeq} before previous completed (${prevCompletedSeq})`)
    if (s.activated_at && prevCompletedAt && s.activated_at < prevCompletedAt) out.push(`stage ${s.position} activated_at before previous completed_at`)
    const compSeq = comp.length === 1 ? Number(comp[0].details.draw_seq) : Infinity
    for (const w of winners.filter((x) => x.stage_id === s.id)) {
      if (s.status === 'pending') out.push(`winner ${w.id} on pending stage ${s.position}`)
      if (actSeq !== null && w.draw_seq < Math.max(1, actSeq)) out.push(`winner ${w.id} seq ${w.draw_seq} before stage ${s.position} activation seq ${actSeq}`)
      if (w.draw_seq > compSeq) out.push(`winner ${w.id} seq ${w.draw_seq} after stage ${s.position} completion seq ${compSeq}`)
      if (s.activated_at && w.created_at < s.activated_at) out.push(`winner ${w.id} created before stage ${s.position} activated_at`)
    }
    if (s.status === 'completed') {
      prevCompletedSeq = compSeq
      prevCompletedAt = s.completed_at
    }
  }
  return out
}

/** Nearest-rank percentile of a list of numbers. */
export function percentile(xs: readonly number[], p: number): number {
  if (xs.length === 0) return NaN
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]
}
