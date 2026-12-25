/**
 * Shared helpers for the browser E2E specs (Agente 05 — QA, phase B).
 *
 * - Each browser context = one device = one anonymous Supabase user.
 * - "Another device" outside the browser (a second organizer, an API player)
 *   uses supabase-js from Node, exactly like the app does.
 * - Direct Postgres access (pg) is ONLY for verification (draw counts, cards).
 */
import { randomUUID } from 'node:crypto'
import { devices, expect, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import pg from 'pg'

export const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:4173/bingo/'
export const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
export const SUPABASE_ANON_KEY =
  process.env.VITE_SUPABASE_ANON_KEY ?? process.env.SUPABASE_ANON_KEY ?? 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH'
export const DB_URL =
  process.env.SUPABASE_DB_URL ?? process.env.ENGINE_PG_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ---------------------------------------------------------------------------
// Devices (browser contexts)
// ---------------------------------------------------------------------------

export interface Device {
  context: BrowserContext
  page: Page
  label: string
  errors: string[]
}

export async function newDevice(browser: Browser, label: string, kind: 'desktop' | 'mobile' = 'desktop'): Promise<Device> {
  const opts =
    kind === 'mobile'
      ? { ...devices['Pixel 7'] }
      : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 }
  const context = await browser.newContext({ ...opts, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`))
  return { context, page, label, errors }
}

export function url(path: string): string {
  return `${BASE}#${path.startsWith('/') ? path : `/${path}`}`
}

// ---------------------------------------------------------------------------
// UI flows
// ---------------------------------------------------------------------------

export interface UiRoom {
  code: string
  hostKey: string
  invite: string
  tvLink: string
}

/**
 * Organizer flow: /criar → preset "Rápido" (line_h ×3, full) + a custom
 * single-cell stage moved to position 1 → host key screen → panel.
 */
export async function createRoomUI(
  page: Page,
  name: string,
  opts: { customFirst?: boolean; lateJoin?: boolean; manual?: boolean; autoPause?: boolean } = {},
): Promise<UiRoom> {
  await page.goto(url('/criar'))
  await page.getByLabel('Nome da sala').fill(name)
  await page.getByRole('button', { name: 'Rápido' }).click()
  await expect(page.locator('[data-testid^="stage-"]')).toHaveCount(2)
  if (opts.lateJoin) await page.getByRole('switch', { name: 'Entrar depois do início' }).click()
  if (opts.manual) await page.getByRole('switch', { name: 'Marcação manual' }).click()
  if (opts.autoPause === false) await page.getByRole('switch', { name: 'Pausar quando alguém ganhar' }).click()
  if (opts.customFirst !== false) {
    await page.getByRole('button', { name: 'Adicionar etapa' }).click()
    const st = page.getByTestId('stage-3')
    await st.getByRole('combobox', { name: 'Padrão' }).click()
    await page.getByRole('option', { name: 'Personalizado…' }).click()
    // a single cell (top-left) → a quick first winner
    await st.getByRole('button', { name: 'Linha 1, coluna B' }).click()
    await expect(st.getByText('1 casa selecionada')).toBeVisible()
    await st.getByLabel('Nome (opcional)').fill('Cantinho')
    await st.getByLabel('Prêmio').fill('Bombom')
    await st.getByRole('button', { name: 'Mover para cima' }).click()
    await page.getByTestId('stage-2').getByRole('button', { name: 'Mover para cima' }).click()
    await expect(page.getByTestId('stage-1')).toContainText('Cantinho')
  }
  return submitCreateUI(page)
}

/** From a filled /criar form: "Criar sala" → key screen → panel. */
export async function submitCreateUI(page: Page): Promise<UiRoom> {
  await page.getByRole('button', { name: 'Criar sala' }).click()
  await page.waitForURL(/#\/sala\/[A-Z0-9]{6}\/chave/, { timeout: 20_000 })
  const code = page.url().match(/sala\/([A-Z0-9]{6})/)![1]
  // shown grouped ("ab12-cd34-…"); the app normalizes pasted keys the same way
  const hostKey = (await page.getByTestId('host-key').textContent())!.replace(/[\s-]+/g, '').toLowerCase()
  const cont = page.getByRole('button', { name: 'Continuar para a sala' })
  await expect(cont).toBeDisabled()
  await page.getByLabel('Guardei a chave em lugar seguro').click()
  await cont.click()
  await page.waitForURL(/organizar/)
  const invite = (await page.getByTestId('invite-link').textContent())!.trim()
  const tvLink = (await page.getByTestId('tv-link').getAttribute('href'))!
  return { code, hostKey, invite, tvLink }
}

export async function joinUI(page: Page, invite: string, name: string): Promise<void> {
  await page.goto(invite)
  await page.getByLabel('Seu nome').fill(name)
  await page.getByRole('button', { name: 'Entrar no bingo' }).click()
  await expect(page.getByTestId('lobby-title')).toBeVisible({ timeout: 20_000 })
}

/** Clicks "Sortear" once and waits until the host panel shows the next ball. */
export async function drawUI(host: Page): Promise<{ seq: number; last: number | null }> {
  const btn = host.getByRole('button', { name: 'Sortear próximo número' })
  await expect(btn).toBeEnabled({ timeout: 15_000 })
  const before = (await readBall(host)).seq
  await btn.click()
  await expect.poll(async () => (await readBall(host)).seq, { timeout: 15_000 }).toBeGreaterThan(before)
  return readBall(host)
}

/** Last ball + count as rendered (host, player or TV screen). */
export async function readBall(page: Page): Promise<{ seq: number; last: number | null }> {
  return page.evaluate(() => {
    const ball = document.querySelector('[data-slot="ball-display"] [data-number]')
    const el = document.querySelector(
      '[data-testid="draw-count"],[data-testid="tv-draw-count"],[data-testid="host-draw-count"]',
    )
    const m = el?.textContent?.match(/Bola (\d+) de 75/)
    const n = ball ? Number(ball.getAttribute('data-number')) : NaN
    return { seq: m ? Number(m[1]) : -1, last: Number.isFinite(n) && n > 0 ? n : null }
  })
}

/** All card cells rendered in the player's card area: [{number, state}] in DOM order (cards × 25). */
export async function cardCells(page: Page): Promise<{ number: number; state: string }[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="cards"] [data-slot="bingo-card"] [role="cell"]')].map((c) => ({
      number: Number(c.getAttribute('data-number')),
      state: String(c.getAttribute('data-state')),
    })),
  )
}

/** Waits until every page renders exactly `expected` (seq and last number). Returns ms waited. */
export async function expectConverged(pages: Page[], expected: { seq: number; last: number | null }, timeout = 15_000) {
  const t0 = Date.now()
  await expect
    .poll(async () => JSON.stringify(await Promise.all(pages.map((p) => readBall(p)))), { timeout })
    .toBe(JSON.stringify(pages.map(() => expected)))
  return Date.now() - t0
}

export async function storageSnapshot(page: Page) {
  return page.evaluate(async () => {
    const ls: Record<string, string> = {}
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!
      ls[k] = localStorage.getItem(k) ?? ''
    }
    const ss: Record<string, string> = {}
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i)!
      ss[k] = sessionStorage.getItem(k) ?? ''
    }
    const idb = 'databases' in indexedDB ? (await indexedDB.databases()).map((d) => d.name ?? '') : ['<unsupported>']
    const cacheKeys = 'caches' in window ? await caches.keys() : []
    const sw = navigator.serviceWorker ? (await navigator.serviceWorker.getRegistrations()).length : 0
    const swController = Boolean(navigator.serviceWorker?.controller)
    return { ls, ss, idb, cacheKeys, sw, swController }
  })
}

// ---------------------------------------------------------------------------
// Node-side "devices" (supabase-js) and DB verification
// ---------------------------------------------------------------------------

export interface ApiUser {
  client: SupabaseClient
  uid: string
}

export async function apiUser(): Promise<ApiUser> {
  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const { data, error } = await client.auth.signInAnonymously()
  if (error || !data.user) throw new Error(`signInAnonymously: ${error?.message}`)
  return { client, uid: data.user.id }
}

export async function rpc<T = unknown>(u: ApiUser, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await u.client.rpc(fn, args)
  if (error) throw new Error(`${fn}: ${error.message}`)
  return data as T
}

export function stageCfg(overrides: Record<string, unknown> = {}) {
  return {
    pattern_key: 'full',
    pattern_name: '',
    custom_mask: null,
    prize: 'Cesta',
    winners_quota: 50,
    allow_repeat_winner: true,
    tie_rule: 'all',
    ...overrides,
  }
}

export function roomCfg(overrides: Record<string, unknown> = {}) {
  return { cards_per_player: 1, allow_late_join: false, auto_pause_on_win: true, stages: [stageCfg()], ...overrides }
}

export async function createRoomApi(host: ApiUser, name: string, cfg: Record<string, unknown> = roomCfg()) {
  return rpc<{ room_id: string; code: string; host_key: string; viewer_key: string }>(host, 'create_room', {
    p_name: name,
    p_config: cfg,
  })
}

export async function drawApi(host: ApiUser, roomId: string): Promise<{ seq: number; number: number; room_status: string }> {
  const seq = (await q<{ s: number }>('select last_draw_seq s from public.rooms where id = $1', [roomId]))[0].s
  return rpc(host, 'draw_next', { p_room_id: roomId, p_request_id: randomUUID(), p_expected_seq: seq })
}

let pool: pg.Pool | null = null
export async function q<T extends pg.QueryResultRow = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  if (!pool) pool = new pg.Pool({ connectionString: DB_URL, max: 3 })
  return (await pool.query<T>(sql, params)).rows
}
export async function closeDb() {
  if (pool) {
    const p = pool
    pool = null
    await p.end()
  }
}

export async function roomIdOf(code: string): Promise<string> {
  return (await q<{ id: string }>('select id from public.rooms where code = $1', [code]))[0].id
}

export async function dbDraws(roomId: string): Promise<number[]> {
  return (await q<{ number: number }>('select number from public.draws where room_id = $1 order by seq', [roomId])).map(
    (r) => r.number,
  )
}

export async function dbCards(roomId: string, playerName: string): Promise<number[][]> {
  return (
    await q<{ numbers: number[] }>(
      `select c.numbers from public.cards c join public.players p on p.id = c.player_id
        where c.room_id = $1 and p.name = $2 order by c.card_no`,
      [roomId, playerName],
    )
  ).map((r) => r.numbers)
}

/** A code with valid format that no room uses. */
export async function unusedCode(): Promise<string> {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  for (;;) {
    const c = Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('')
    if ((await q('select 1 from public.rooms where code = $1', [c])).length === 0) return c
  }
}

// ---------------------------------------------------------------------------
// Sound instrumentation (Fase C): counts Web Audio oscillators per "sound"
// ---------------------------------------------------------------------------

/**
 * Init script: wraps AudioContext so every OscillatorNode.start() is recorded
 * in window.__osc as {b, freq}. Oscillators started in the same synchronous
 * task (same burst id b) form one sound; src/lib/sound.ts uses 6 oscillators for "draw"
 * (plim), 7 for "winner", 34 for "my_win" (fanfare) and 1 for mark/unmark.
 */
export const AUDIO_PROBE = `(() => {
  const C = window.AudioContext || window.webkitAudioContext;
  if (!C) return;
  window.__osc = [];
  window.__audioCtx = 0;
  class Probe extends C {
    constructor(...a) { super(...a); window.__audioCtx++; }
    createOscillator() {
      const o = super.createOscillator();
      const start = o.start.bind(o);
      o.start = (...args) => {
        // one burst = every start() in the same synchronous task (cleared by a microtask)
        if (window.__burst == null) { window.__burst = (window.__bursts = (window.__bursts || 0) + 1); Promise.resolve().then(() => { window.__burst = null; }); }
        window.__osc.push({ b: window.__burst, freq: o.frequency.value });
        return start(...args);
      };
      return o;
    }
  }
  window.AudioContext = Probe;
  if (window.webkitAudioContext) window.webkitAudioContext = Probe;
})()`

export type SoundName = 'draw' | 'winner' | 'my_win' | 'mark' | 'unmark' | `other(${number})`

/** Sounds played so far on the page (bursts of oscillator starts). */
export async function soundsPlayed(page: Page): Promise<SoundName[]> {
  const osc = await page.evaluate(() => (window as unknown as { __osc?: { b: number; freq: number }[] }).__osc ?? [])
  const bursts: { b: number; freq: number }[][] = []
  for (const o of osc) {
    const last = bursts[bursts.length - 1]
    if (last && last[0].b === o.b) last.push(o)
    else bursts.push([o])
  }
  return bursts.map((b) => {
    if (b.length === 6) return 'draw'
    if (b.length === 7) return 'winner'
    if (b.length === 34) return 'my_win'
    if (b.length === 1) return b[0].freq > 1000 ? 'mark' : 'unmark'
    return `other(${b.length})` as SoundName
  })
}
