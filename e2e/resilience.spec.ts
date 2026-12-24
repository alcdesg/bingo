/**
 * E2E 2 — resilience (Agente 05 — QA, phase B).
 *
 * Reload mid-game, offline/online convergence while another host device keeps
 * drawing, double/triple clicks on "Sortear", connection loss in the middle of
 * a draw, host-only screens, wrong host key, and room isolation in the UI.
 * The database (pg) is the oracle; game actions go through the app or RPC.
 */
import { expect, test } from '@playwright/test'
import {
  apiUser,
  cardCells,
  closeDb,
  createRoomApi,
  createRoomUI,
  dbDraws,
  drawApi,
  drawUI,
  expectConverged,
  joinUI,
  newDevice,
  q,
  readBall,
  roomCfg,
  roomIdOf,
  rpc,
  sleep,
  stageCfg,
  url,
  type Device,
} from './helpers'

test.afterAll(async () => {
  await closeDb()
})

const sortear = (d: Device) => d.page.getByRole('button', { name: 'Sortear próximo número' })

async function hostWithPlayer(browser: import('@playwright/test').Browser, roomName: string) {
  const host = await newDevice(browser, 'host', 'desktop')
  const room = await createRoomUI(host.page, roomName, { customFirst: false })
  const roomId = await roomIdOf(room.code)
  const player = await newDevice(browser, 'player', 'mobile')
  await joinUI(player.page, room.invite, 'Lia')
  await expect(host.page.getByTestId('player-row')).toHaveCount(1)
  await host.page.getByRole('button', { name: 'Começar partida' }).click()
  await expect(sortear(host)).toBeEnabled()
  return { host, player, room, roomId }
}

test('reload mid-game keeps the same card numbers and progress (player and host)', async ({ browser }) => {
  const { host, player, roomId } = await hostWithPlayer(browser, 'Recarregar')
  try {
    for (let i = 0; i < 4; i++) await drawUI(host.page)
    const db = await dbDraws(roomId)
    const expected = { seq: db.length, last: db[db.length - 1] }
    await expectConverged([host.page, player.page], expected)
    const cellsBefore = await cardCells(player.page)
    expect(cellsBefore.filter((c) => c.state === 'drawn').length).toBe(cellsBefore.filter((c) => db.includes(c.number)).length)

    await player.page.reload()
    await host.page.reload()
    await expectConverged([host.page, player.page], expected)
    expect(await cardCells(player.page)).toEqual(cellsBefore)
    // the host is still the host after reload (controls, not the recovery form)
    await expect(sortear(host)).toBeEnabled()
    await expect(host.page.getByText('Recuperar acesso de organizador')).toHaveCount(0)
    // and the game goes on
    const next = await drawUI(host.page)
    await expectConverged([host.page, player.page], next)
  } finally {
    await host.context.close()
    await player.context.close()
  }
})

test('offline: banner + actions disabled; draws from another host device meanwhile; back online converges without reload', async ({
  browser,
}) => {
  const { host, player, room, roomId } = await hostWithPlayer(browser, 'Sem rede')
  try {
    await drawUI(host.page)
    // a second organizer device (API) with the host key
    const host2 = await apiUser()
    await rpc(host2, 'claim_host', { p_code: room.code, p_host_key: room.hostKey })

    for (const d of [host, player]) await d.page.evaluate(() => ((window as unknown as { __noReload: number }).__noReload = 1))
    await player.context.setOffline(true)
    await host.context.setOffline(true)
    await expect(player.page.getByTestId('offline-banner')).toBeVisible()
    await expect(host.page.getByTestId('offline-banner')).toBeVisible()
    await expect(host.page.getByTestId('actions-disabled')).toHaveText('Sem conexão — aguarde para sortear.')
    await expect(sortear(host)).toBeDisabled()
    await expect(host.page.getByRole('button', { name: 'Pausar' })).toBeDisabled()
    const frozen = await readBall(player.page)

    for (let i = 0; i < 3; i++) await drawApi(host2, roomId)
    await sleep(1500)
    // offline screens never invent state: still the old ball, flagged as possibly stale
    expect(await readBall(player.page)).toEqual(frozen)

    await player.context.setOffline(false)
    await host.context.setOffline(false)
    const db = await dbDraws(roomId)
    const t = await expectConverged([host.page, player.page], { seq: db.length, last: db[db.length - 1] }, 20_000)
    console.info(`[metrics] convergence after coming back online: ${t} ms`)
    await expect(player.page.getByTestId('offline-banner')).toHaveCount(0)
    await expect(sortear(host)).toBeEnabled()
    for (const d of [host, player])
      expect(await d.page.evaluate(() => (window as unknown as { __noReload?: number }).__noReload)).toBe(1)
    const drawn = new Set(db)
    const cells = await cardCells(player.page)
    expect(cells.filter((c) => c.number > 0 && (c.state === 'drawn') !== drawn.has(c.number))).toEqual([])
  } finally {
    await host.context.close()
    await player.context.close()
  }
})

test('double / triple fast clicks on "Sortear" draw exactly one number each time', async ({ browser }) => {
  const { host, player, roomId } = await hostWithPlayer(browser, 'Clique duplo')
  try {
    const btn = sortear(host)
    const results: string[] = []
    const gestures: [string, () => Promise<void>][] = [
      ['dblclick', () => btn.dblclick()],
      ['triple click', () => btn.click({ clickCount: 3 })],
      [
        '3 mouse clicks without waiting',
        async () => {
          const box = (await btn.boundingBox())!
          const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
          await Promise.all([host.page.mouse.click(x, y), host.page.mouse.click(x, y), host.page.mouse.click(x, y)])
        },
      ],
      [
        '3 synchronous DOM clicks in one task',
        () =>
          btn.evaluate((el: HTMLElement) => {
            el.click()
            el.click()
            el.click()
          }),
      ],
    ]
    for (const [name, gesture] of gestures) {
      await expect(btn).toBeEnabled()
      const before = (await dbDraws(roomId)).length
      await gesture()
      await expect.poll(async () => (await readBall(host.page)).seq, { timeout: 15_000 }).toBe(before + 1)
      await sleep(1500) // give any extra request time to land
      const after = await dbDraws(roomId)
      results.push(`${name}: +${after.length - before}`)
      expect(after.length, name).toBe(before + 1)
      await expectConverged([host.page, player.page], { seq: after.length, last: after[after.length - 1] })
    }
    console.info(`[metrics] fast clicks → draws: ${results.join('; ')}`)
  } finally {
    await host.context.close()
    await player.context.close()
  }
})

test('connection drops right after clicking "Sortear": exactly one number is drawn and the UI converges', async ({ browser }) => {
  const { host, player, roomId } = await hostWithPlayer(browser, 'Queda no sorteio')
  try {
    for (const offlineMs of [0, 2000]) {
      await expect(sortear(host)).toBeEnabled()
      const before = (await dbDraws(roomId)).length
      // drop the network at the moment the request leaves
      const sent = host.page.waitForRequest((r) => r.url().includes('/rest/v1/rpc/draw_next'))
      await sortear(host).click()
      await sent
      await host.context.setOffline(true)
      await sleep(offlineMs)
      await host.context.setOffline(false)
      const db = await (async () => {
        for (let i = 0; i < 60; i++) {
          const d = await dbDraws(roomId)
          if (d.length > before) return d
          await sleep(250)
        }
        return dbDraws(roomId)
      })()
      await sleep(2000) // any retry has landed by now
      const final = await dbDraws(roomId)
      expect(final.length, `offline ${offlineMs} ms`).toBe(before + 1)
      expect(final).toEqual(db)
      await expectConverged([host.page, player.page], { seq: final.length, last: final[final.length - 1] }, 20_000)
    }
    // the request is idempotent by request_id: same id twice in DB is impossible
    const dup = await q<{ n: number }>('select count(*)::int n from (select request_id from public.draws where room_id = $1 group by 1 having count(*) > 1) x', [roomId])
    expect(dup[0].n).toBe(0)
  } finally {
    await host.context.close()
    await player.context.close()
  }
})

test('non-host opening /organizar sees the recovery form; a wrong host key is rejected, the right one gives control', async ({
  browser,
}) => {
  const owner = await apiUser()
  const rm = await createRoomApi(owner, 'Só organizador', roomCfg())
  const intruder = await newDevice(browser, 'intruder', 'desktop')
  try {
    await intruder.page.goto(url(`/sala/${rm.code}/organizar`))
    await expect(intruder.page.getByText('Recuperar acesso de organizador')).toBeVisible()
    await expect(intruder.page.getByRole('button', { name: /Começar partida|Sortear/ })).toHaveCount(0)
    await expect(intruder.page.getByTestId('host-actions')).toHaveCount(0)

    await intruder.page.getByLabel('Chave do organizador').fill('0000-1111-2222-3333-4444-5555-6666-7777')
    await intruder.page.getByRole('button', { name: /Recuperar acesso/ }).click()
    await expect(intruder.page.getByText('Chave inválida. Confira se copiou a chave completa.')).toBeVisible()
    await expect(intruder.page.getByTestId('host-actions')).toHaveCount(0)
    // still not host in the DB
    expect(await rpc<{ is_host: boolean }>(owner, 'get_room_by_code', { p_code: rm.code })).toMatchObject({ is_host: true })

    await intruder.page.getByLabel('Chave do organizador').fill(rm.host_key)
    await intruder.page.getByRole('button', { name: /Recuperar acesso/ }).click()
    await expect(intruder.page.getByTestId('host-actions')).toBeVisible()
    await expect(intruder.page.getByRole('button', { name: 'Editar etapas' })).toBeVisible()
  } finally {
    await intruder.context.close()
  }
})

test('room isolation in the UI: two rooms in parallel never leak numbers', async ({ browser }) => {
  const hostA = await apiUser()
  const hostB = await apiUser()
  const cfg = roomCfg({ stages: [stageCfg({ pattern_key: 'full' })] })
  const a = await createRoomApi(hostA, 'Sala A', cfg)
  const b = await createRoomApi(hostB, 'Sala B', cfg)
  const pa = await newDevice(browser, 'pa', 'mobile')
  const pb = await newDevice(browser, 'pb', 'mobile')
  try {
    await joinUI(pa.page, url(`/sala/${a.code}`), 'Alice')
    await joinUI(pb.page, url(`/sala/${b.code}`), 'Bruno')
    await rpc(hostA, 'start_game', { p_room_id: a.room_id })
    await rpc(hostB, 'start_game', { p_room_id: b.room_id })
    for (let i = 0; i < 6; i++) {
      await drawApi(hostA, a.room_id)
      if (i % 2 === 0) await drawApi(hostB, b.room_id)
    }
    const da = await dbDraws(a.room_id)
    const dbb = await dbDraws(b.room_id)
    await expectConverged([pa.page], { seq: da.length, last: da[da.length - 1] })
    await expectConverged([pb.page], { seq: dbb.length, last: dbb[dbb.length - 1] })
    for (const [d, drawn] of [
      [pa, new Set(da)],
      [pb, new Set(dbb)],
    ] as const) {
      const cells = await cardCells(d.page)
      expect(cells.filter((c) => c.number > 0 && (c.state === 'drawn') !== drawn.has(c.number))).toEqual([])
    }
    await expect(pa.page.getByText('Ver todos os números (6/75)')).toBeVisible()
    await expect(pb.page.getByText('Ver todos os números (3/75)')).toBeVisible()
  } finally {
    await pa.context.close()
    await pb.context.close()
  }
})
