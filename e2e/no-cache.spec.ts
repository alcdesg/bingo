/**
 * E2E 3 — PRODUCT OWNER RULE (docs/architecture.md §7.1), Agente 05 — QA.
 *
 * "Toda interação/request de jogo é feita direto com o banco, nunca com cache
 * armazenado no navegador." After a real game (host + 2 players + TV):
 *  - storage on every device holds only the Supabase auth session (sb-*) and,
 *    on the organizer device only, bingo:host-key:<CODE> / bingo:viewer-key:<CODE>;
 *  - no game state anywhere (localStorage, sessionStorage, IndexedDB, Cache
 *    Storage), no service worker;
 *  - every RPC goes to the network with cache mode no-store (the browser adds
 *    Pragma/Cache-Control: no-cache for no-store requests — Fetch spec) and is
 *    never served from the HTTP cache (CDP);
 *  - on reload the snapshot is fetched from the DB again: if that request is
 *    blocked the app shows loading/error, never the previous numbers.
 */
import { expect, test, type Page, type Request } from '@playwright/test'
import {
  cardCells,
  closeDb,
  createRoomUI,
  dbDraws,
  drawUI,
  expectConverged,
  joinUI,
  newDevice,
  readBall,
  roomIdOf,
  sleep,
  storageSnapshot,
  type Device,
} from './helpers'

test.afterAll(async () => {
  await closeDb()
})

// 26/12: the room theme is game data too (rooms.theme) — never cached in the browser
const GAME_WORDS = /"(draws|cards|numbers|last_draw_seq|last_draw_number|winners|stages|snapshot|players|theme)"/
const THEME_VALUES = /\b(classico|natal|ano_novo|pascoa|festa_junina|verao|inverno|aniversario)\b/

function trackRpc(page: Page) {
  const reqs: Request[] = []
  page.on('request', (r) => {
    if (r.url().includes('/rest/v1/rpc/')) reqs.push(r)
  })
  return reqs
}

test('after a game: only auth session + organizer keys in storage, no game state, no service worker', async ({ browser }) => {
  const host = await newDevice(browser, 'host', 'desktop')
  const players: Device[] = []
  let tv: Device | null = null
  try {
    const room = await createRoomUI(host.page, 'Sem cache', { customFirst: false })
    const roomId = await roomIdOf(room.code)
    for (const name of ['Nina', 'Otto']) {
      const d = await newDevice(browser, name, 'mobile')
      await joinUI(d.page, room.invite, name)
      players.push(d)
    }
    tv = await newDevice(browser, 'tv', 'desktop')
    await tv.page.goto(room.tvLink)
    await expect(tv.page.getByTestId('tv-code')).toHaveText(room.code)
    await host.page.getByRole('button', { name: 'Começar partida' }).click()
    for (let i = 0; i < 5; i++) await drawUI(host.page)
    const db = await dbDraws(roomId)
    await expectConverged([host.page, tv.page, ...players.map((p) => p.page)], { seq: db.length, last: db[db.length - 1] })

    const report: Record<string, unknown> = {}
    for (const d of [host, tv, ...players]) {
      const s = await storageSnapshot(d.page)
      report[d.label] = { ls: Object.keys(s.ls), ss: Object.keys(s.ss), idb: s.idb, caches: s.cacheKeys, sw: s.sw }
      const allowed = (k: string) =>
        k.startsWith('sb-') || (d === host && (k === `bingo:host-key:${room.code}` || k === `bingo:viewer-key:${room.code}`))
      expect(Object.keys(s.ls).filter((k) => !allowed(k)), `${d.label}: unexpected localStorage keys`).toEqual([])
      expect(Object.keys(s.ls).some((k) => k.startsWith('sb-')), `${d.label}: has the auth session`).toBe(true)
      if (d === host) {
        expect(s.ls[`bingo:host-key:${room.code}`]).toBe(room.hostKey)
        expect(s.ls[`bingo:viewer-key:${room.code}`]).toMatch(/^[0-9a-f]+$/)
      }
      for (const [k, v] of Object.entries(s.ls)) {
        expect(GAME_WORDS.test(v), `${d.label}: localStorage[${k}] looks like game state`).toBe(false)
        expect(THEME_VALUES.test(k) || (!k.startsWith('sb-') && THEME_VALUES.test(v)), `${d.label}: localStorage[${k}] holds a theme`).toBe(false)
        for (const n of db) expect(v.includes(`[${n},`) || v.includes(`,${n}]`), `${d.label}: ${k} holds a number list`).toBe(false)
      }
      expect(Object.keys(s.ss).filter((k) => !k.startsWith('sb-')), `${d.label}: sessionStorage`).toEqual([])
      for (const [k, v] of Object.entries(s.ss)) expect(GAME_WORDS.test(v) || THEME_VALUES.test(k), `${d.label}: sessionStorage[${k}]`).toBe(false)
      expect(s.idb, `${d.label}: IndexedDB databases`).toEqual([])
      expect(s.cacheKeys, `${d.label}: Cache Storage`).toEqual([])
      expect(s.sw, `${d.label}: service workers`).toBe(0)
      expect(s.swController).toBe(false)
    }
    console.info(`[metrics] storage per device: ${JSON.stringify(report)}`)

    // no offline copy of the app either: without network a reload cannot render anything
    const p = players[0]
    await p.context.setOffline(true)
    const err = await p.page.reload().then(
      () => null,
      (e: Error) => e.message,
    )
    expect(err ?? '', 'offline reload must fail (nothing cached by a service worker)').toMatch(/ERR_INTERNET_DISCONNECTED/)
    await p.context.setOffline(false)
  } finally {
    for (const d of [host, tv, ...players]) await d?.context.close()
  }
})

test('every RPC goes to the network with cache mode no-store, never from the HTTP cache; each refresh is a new request', async ({
  browser,
}) => {
  const host = await newDevice(browser, 'host', 'desktop')
  const player = await newDevice(browser, 'player', 'mobile')
  try {
    const room = await createRoomUI(host.page, 'Rede sempre', { customFirst: false })
    const roomId = await roomIdOf(room.code)
    const reqs = trackRpc(player.page)
    const cdp = await player.context.newCDPSession(player.page)
    await cdp.send('Network.enable')
    const fromCache: string[] = []
    cdp.on('Network.requestServedFromCache', (e) => fromCache.push(e.requestId))
    cdp.on('Network.responseReceived', (e) => {
      if (e.response.url.includes('/rest/v1/') && (e.response.fromDiskCache || e.response.fromPrefetchCache))
        fromCache.push(e.response.url)
    })

    await joinUI(player.page, room.invite, 'Pia')
    await host.page.getByRole('button', { name: 'Começar partida' }).click()
    for (let i = 0; i < 3; i++) await drawUI(host.page)
    const db = await dbDraws(roomId)
    await expectConverged([player.page], { seq: db.length, last: db[db.length - 1] })

    const states = () => reqs.filter((r) => r.url().endsWith('/rpc/get_room_state'))
    const before = states().length
    expect(before).toBeGreaterThanOrEqual(4) // initial + one per draw doorbell (at least)
    for (let i = 0; i < 3; i++) {
      await player.page.reload()
      await expectConverged([player.page], { seq: db.length, last: db[db.length - 1] })
    }
    expect(states().length, 'each reload fetches the snapshot from the DB again').toBeGreaterThanOrEqual(before + 3)

    const responses = await Promise.all(reqs.map(async (r) => ({ r, res: await r.response() })))
    for (const { r, res } of responses) {
      const h = await r.allHeaders()
      expect(h['cache-control'], `${r.url()} cache-control`).toBe('no-cache')
      expect(h['pragma'], `${r.url()} pragma`).toBe('no-cache')
      expect(res, `${r.url()} got a network response`).not.toBeNull()
      expect(res!.fromServiceWorker()).toBe(false)
    }
    expect(fromCache, 'requests served from the HTTP cache').toEqual([])
    console.info(
      `[metrics] player RPCs: ${reqs.length} (${[...new Set(reqs.map((r) => r.url().split('/rpc/')[1]))].join(', ')}), ` +
        `all no-store, 0 from cache`,
    )
  } finally {
    await host.context.close()
    await player.context.close()
  }
})

test('reload with the snapshot RPC blocked shows loading/error — never the previous numbers — then recovers from the DB', async ({
  browser,
}) => {
  const host = await newDevice(browser, 'host', 'desktop')
  const player = await newDevice(browser, 'player', 'mobile')
  try {
    const room = await createRoomUI(host.page, 'Sem resposta', { customFirst: false })
    const roomId = await roomIdOf(room.code)
    await joinUI(player.page, room.invite, 'Rui')
    await host.page.getByRole('button', { name: 'Começar partida' }).click()
    for (let i = 0; i < 4; i++) await drawUI(host.page)
    const db = await dbDraws(roomId)
    await expectConverged([player.page], { seq: db.length, last: db[db.length - 1] })
    expect((await cardCells(player.page)).length).toBe(25)

    let blocked = 0
    await player.page.route('**/rest/v1/rpc/get_room_state', async (route) => {
      blocked++
      await route.abort('internetdisconnected')
    })
    await player.page.reload()
    await expect.poll(() => blocked, { timeout: 10_000 }).toBeGreaterThan(0)
    // while the DB cannot be reached: no ball, no count, no card from a previous render
    for (let i = 0; i < 6; i++) {
      expect(await readBall(player.page)).toEqual({ seq: -1, last: null })
      expect(await cardCells(player.page)).toEqual([])
      await sleep(250)
    }
    await expect(
      player.page.getByText(/Carregando|Entrando na sala|Não foi possível carregar|Algo deu errado|Verifique sua internet/).first(),
    ).toBeVisible()

    // the host draws meanwhile; when the DB is reachable again the player gets the NEW state
    await drawUI(host.page)
    const db2 = await dbDraws(roomId)
    await player.page.unroute('**/rest/v1/rpc/get_room_state')
    const retry = player.page.getByRole('button', { name: 'Tentar novamente' })
    if (await retry.isVisible()) await retry.click()
    // The app retries a failed read on its own within ≤ 5 s (1 s, 2 s, 4 s, 5 s backoff):
    // no need to wait for the 20 s safety poll.
    await expectConverged([player.page], { seq: db2.length, last: db2[db2.length - 1] }, 15_000)
    expect((await cardCells(player.page)).length).toBe(25)
  } finally {
    await host.context.close()
    await player.context.close()
  }
})
