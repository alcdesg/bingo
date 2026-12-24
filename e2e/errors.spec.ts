/**
 * E2E 4 — error screens in Portuguese (Agente 05 — QA, phase B).
 * Tagged @mobile: runs on Desktop Chrome AND on the Pixel 7 project.
 *
 * unknown room code · room_locked (late join off) · removed player · finished room,
 * plus the positive control (late join on → can join a running game).
 */
import { expect, test } from '@playwright/test'
import {
  apiUser,
  closeDb,
  createRoomApi,
  joinUI,
  newDevice,
  q,
  roomCfg,
  rpc,
  unusedCode,
  url,
} from './helpers'

test.afterAll(async () => {
  await closeDb()
})

async function runningRoom(lateJoin: boolean) {
  const host = await apiUser()
  const rm = await createRoomApi(host, lateJoin ? 'Entrada livre' : 'Portas fechadas', roomCfg({ allow_late_join: lateJoin }))
  const p = await apiUser()
  await rpc(p, 'join_room', { p_code: rm.code, p_name: 'Primeiro' })
  await rpc(host, 'start_game', { p_room_id: rm.room_id })
  return { host, rm }
}

test.describe('error messages in Portuguese @mobile', () => {
  test('unknown room code: home form and direct link', async ({ page }) => {
    const code = await unusedCode()
    await page.goto(url('/'))
    const input = page.getByLabel('Tem um código?')
    await input.fill('AB1')
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await expect(page.getByText('O código tem 6 letras e números.')).toBeVisible()
    await input.fill(code.toLowerCase())
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await expect(
      page.getByText('Sala não encontrada. Confira o código ou peça um novo link ao organizador.'),
    ).toBeVisible()

    await page.goto(url(`/sala/${code}`))
    await expect(page.getByRole('heading', { name: 'Sala não encontrada' })).toBeVisible()
    await expect(page.getByText('Confira o código ou peça um novo link ao organizador.')).toBeVisible()
    await expect(page.getByLabel('Seu nome')).toHaveCount(0)
  })

  test('room_locked: game already started and late join is off', async ({ page }) => {
    const { rm } = await runningRoom(false)
    await page.goto(url(`/sala/${rm.code}`))
    await expect(page.getByRole('heading', { name: 'A partida já começou' })).toBeVisible()
    await expect(page.getByText('A partida já começou e esta sala não aceita novos jogadores.')).toBeVisible()
    await expect(page.getByText('Peça para acompanhar pela TV.')).toBeVisible()
    await expect(page.getByLabel('Seu nome')).toHaveCount(0)
  })

  test('late join on: a newcomer can still join a running game (positive control)', async ({ page }) => {
    const { rm } = await runningRoom(true)
    await page.goto(url(`/sala/${rm.code}`))
    await page.getByLabel('Seu nome').fill('Atrasado')
    await page.getByRole('button', { name: 'Entrar no bingo' }).click()
    await expect(page.getByTestId('cards').locator('[role="cell"]')).toHaveCount(25)
    await expect(page.getByTestId('draw-count')).toHaveText('Bola 0 de 75')
  })

  test('removed player: removed from the host panel → "Você saiu da sala" live, and on reopen', async ({ page, browser }) => {
    const owner = await apiUser()
    const rm = await createRoomApi(owner, 'Remoção', roomCfg())
    await joinUI(page, url(`/sala/${rm.code}`), 'Zeca')
    // organizer removes Zeca from the panel (desktop device with the host key)
    const host = await newDevice(browser, 'host', 'desktop')
    try {
      await host.page.goto(url(`/sala/${rm.code}/organizar`))
      await host.page.getByLabel('Chave do organizador').fill(rm.host_key)
      await host.page.getByRole('button', { name: /Recuperar acesso/ }).click()
      await host.page.getByRole('button', { name: 'Remover Zeca' }).click()
      await host.page.getByRole('dialog').getByRole('button', { name: 'Remover', exact: true }).click()
      await expect(host.page.getByTestId('player-row').filter({ hasText: 'Zeca' })).toContainText('Removido')
      await expect(host.page.getByRole('heading', { name: 'Jogadores (0)' })).toBeVisible()
    } finally {
      await host.context.close()
    }
    const t0 = Date.now()
    await expect(page.getByRole('heading', { name: 'Você saiu da sala' })).toBeVisible({ timeout: 25_000 })
    console.info(`[metrics] removed player screen shown ${Date.now() - t0} ms after the host confirmed`)
    await expect(page.getByText('Você foi removido desta sala pelo organizador.')).toBeVisible()
    await expect(page.getByTestId('cards')).toHaveCount(0)
    // reopening: get_room_by_code does not say "removed", so the join form shows;
    // trying to join again is refused with the same Portuguese screen (player_removed)
    await page.reload()
    await page.getByLabel('Seu nome').fill('Zeca de novo')
    await page.getByRole('button', { name: 'Entrar no bingo' }).click()
    await expect(page.getByRole('heading', { name: 'Você saiu da sala' })).toBeVisible()
    await expect(page.getByText('Você foi removido desta sala pelo organizador.')).toBeVisible()
    const st = await q<{ status: string }>(
      `select p.status from public.players p join public.rooms r on r.id = p.room_id where r.code = $1 and p.name = 'Zeca'`,
      [rm.code],
    )
    expect(st[0].status).toBe('removed')
  })

  test('finished room: a newcomer opening the invite sees "Esta partida já acabou"', async ({ page }) => {
    const { host, rm } = await runningRoom(true)
    await rpc(host, 'finish_game', { p_room_id: rm.room_id })
    await page.goto(url(`/sala/${rm.code}`))
    await expect(page.getByRole('heading', { name: 'Esta partida já acabou' })).toBeVisible()
    await expect(page.getByText('Esta partida já foi encerrada.')).toBeVisible()
    await expect(page.getByLabel('Seu nome')).toHaveCount(0)
  })

  test('TV link with a wrong key → "Chave inválida"', async ({ page }) => {
    const owner = await apiUser()
    const rm = await createRoomApi(owner, 'TV errada', roomCfg())
    await page.goto(url(`/sala/${rm.code}/tv?k=${'0'.repeat(32)}`))
    await expect(page.getByRole('heading', { name: 'Chave inválida' })).toBeVisible()
    await expect(page.getByTestId('tv-code')).toHaveCount(0)
  })
})

// Regression (fixed: lobby poll 5 s): remove_player bumps rooms.version, but the removed player is no
// longer a member, so RLS filters the realtime doorbell out; the "Você saiu da
// sala" screen only appears at the next 20 s poll (measured ~18.5 s).
test('regression: a removed player is told in real time (≤ 8 s), not only at the 20 s poll', async ({ page }) => {
  const owner = await apiUser()
  const rm = await createRoomApi(owner, 'Remoção rápida', roomCfg())
  await joinUI(page, url(`/sala/${rm.code}`), 'Tati')
  const player = await q<{ id: string }>(
    `select p.id from public.players p join public.rooms r on r.id = p.room_id where r.code = $1`,
    [rm.code],
  )
  // let the player's realtime channel settle, then remove through the RPC
  await page.waitForTimeout(1500)
  await rpc(owner, 'remove_player', { p_room_id: rm.room_id, p_player_id: player[0].id })
  await expect(page.getByRole('heading', { name: 'Você saiu da sala' })).toBeVisible({ timeout: 8_000 })
})
