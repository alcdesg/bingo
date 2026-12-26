/**
 * Fase D (26/12) — Agente 05 (QA). Navigation / CX (docs/ux.md §12, src/lib/nav.ts).
 *
 * C1 Criar sala: Cancelar / ‹ Início clean → home; dirty → "Descartar a nova
 *    partida?", "Voltar a editar" keeps every value, "Descartar" → home and no
 *    room; native beforeunload only while dirty.
 * C2 Every non-home screen: the in-app back control, its label and its
 *    destination (table of §12.1), with/without confirmation per status.
 * C3 Key screen guard ("Você guardou a chave?") until copied / "Guardei".
 * C4 Player "Sair da sala" → home → back via "Minhas salas" and via the invite
 *    link with the SAME cards.
 * C5 Host leaving a running game → confirm → home → back to the panel with the
 *    game intact (and it keeps drawing).
 * C6 Browser back from "Editar etapas e tema" (?etapas) → panel.
 * C7 Loading screens offer "Voltar ao início" after 8 s when the RPC hangs.
 */
import { expect, test, type Browser, type Page } from '@playwright/test'
import {
  apiUser,
  cardCells,
  closeDb,
  createRoomApi,
  dbCards,
  dbDraws,
  drawApi,
  joinUI,
  newDevice,
  q,
  roomCfg,
  roomIdOf,
  rpc,
  sleep,
  unusedCode,
  url,
  type Device,
} from './helpers'

test.afterAll(async () => {
  await closeDb()
})

const HOME = /#\/$/
const hashOf = (p: Page) => decodeURIComponent(new URL(p.url()).hash)

/** Host device for an API-created room: the organizer key is put where the app keeps it, then claimed. */
async function hostDevice(browser: Browser, code: string, hostKey: string, label = 'host'): Promise<Device> {
  const d = await newDevice(browser, label, 'desktop')
  await d.page.goto(url('/'))
  await d.page.evaluate(([c, k]) => localStorage.setItem(`bingo:host-key:${c}`, k), [code, hostKey])
  await d.page.goto(url(`/sala/${code}/organizar`))
  await expect(d.page.getByTestId('host-actions')).toBeVisible({ timeout: 20_000 })
  return d
}

const rows: string[] = []
/** Clicks the header back control and checks label, (optional) confirmation and destination. */
async function back(
  page: Page,
  screen: string,
  label: string,
  dest: RegExp,
  confirm?: { title: string; stay: string; go: string },
) {
  const b = page.getByTestId('back-button')
  await expect(b, `${screen}: back-button`).toHaveCount(1)
  await expect(b).toBeVisible()
  await expect(b).toHaveText(label)
  const box = await b.boundingBox()
  if (confirm) {
    const before = hashOf(page)
    await b.click()
    const dlg = page.getByRole('dialog')
    await expect(dlg.getByRole('heading', { name: confirm.title })).toBeVisible()
    await dlg.getByRole('button', { name: confirm.stay, exact: true }).click()
    await expect(dlg).toHaveCount(0)
    expect(hashOf(page), `${screen}: "${confirm.stay}" keeps the screen`).toBe(before)
    await b.click()
    await page.getByRole('dialog').getByRole('button', { name: confirm.go, exact: true }).click()
  } else {
    await b.click()
    // no confirmation dialog for a clean exit
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  await expect(page).toHaveURL(dest)
  rows.push(`${screen} | ‹ ${label} | ${hashOf(page)} | ${confirm ? confirm.title : '—'} | ${Math.round(box!.width)}×${Math.round(box!.height)}`)
}

test('C1 Criar sala: Cancelar and ‹ Início — clean leaves at once; dirty asks, "Voltar a editar" keeps values, "Descartar" leaves without a room; beforeunload only when dirty', async ({
  browser,
}) => {
  const d = await newDevice(browser, 'org', 'mobile')
  try {
    const page = d.page
    // clean → Cancelar
    await page.goto(url('/criar'))
    await page.getByRole('button', { name: 'Cancelar' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page).toHaveURL(HOME)
    // clean → ‹ Início
    await page.goto(url('/criar'))
    await back(page, 'criar (limpo)', 'Início', HOME)

    // dirty
    await page.goto(url('/criar'))
    await page.getByLabel('Nome da sala').fill('Partida desistida QA')
    await page.getByRole('radio', { name: 'Inverno', exact: true }).check()
    await page.getByRole('switch', { name: 'Marcação manual' }).click()
    await page.getByRole('button', { name: 'Aumentar cartelas por jogador' }).click()
    await page.getByRole('button', { name: 'Rápido' }).click()
    const snapshot = async () => ({
      name: await page.getByLabel('Nome da sala').inputValue(),
      theme: await page.getByRole('radio', { name: 'Inverno', exact: true }).isChecked(),
      manual: await page.getByRole('switch', { name: 'Marcação manual' }).getAttribute('aria-checked'),
      cards: await page.getByRole('group', { name: 'Cartelas por jogador' }).locator('output').textContent(),
      stages: await page.locator('[data-testid^="stage-"]').count(),
      preset: await page.getByTestId('preset-current').textContent(),
    })
    const filled = await snapshot()
    expect(filled).toEqual({
      name: 'Partida desistida QA',
      theme: true,
      manual: 'true',
      cards: '2',
      stages: 2,
      preset: 'Vai ser jogado: Rápido (2 etapas)',
    })
    for (const how of ['Cancelar', 'back'] as const) {
      if (how === 'Cancelar') await page.getByRole('button', { name: 'Cancelar' }).click()
      else await page.getByTestId('back-button').click()
      const dlg = page.getByRole('dialog')
      await expect(dlg.getByRole('heading', { name: 'Descartar a nova partida?' })).toBeVisible()
      await expect(dlg).toContainText('Nenhuma sala foi criada ainda')
      await dlg.getByRole('button', { name: 'Voltar a editar' }).click()
      await expect(dlg).toHaveCount(0)
      await expect(page).toHaveURL(/#\/criar$/)
      expect(await snapshot(), `values kept after "Voltar a editar" (${how})`).toEqual(filled)
    }
    // native warning on close/reload while dirty
    const dialogs: string[] = []
    page.on('dialog', (dl) => {
      dialogs.push(dl.type())
      void dl.dismiss()
    })
    await page.close({ runBeforeUnload: true })
    await expect.poll(() => dialogs).toEqual(['beforeunload'])
    expect(page.isClosed(), 'dismissing the native warning keeps the page').toBe(false)
    expect(await snapshot()).toEqual(filled)
    // confirm discard
    await page.getByRole('button', { name: 'Cancelar' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Descartar', exact: true }).click()
    await expect(page).toHaveURL(HOME)
    expect(await q(`select 1 from public.rooms where name = 'Partida desistida QA'`)).toEqual([])
    // a fresh, untouched form does not warn
    await page.goto(url('/criar'))
    await page.getByLabel('Nome da sala').click()
    await page.close({ runBeforeUnload: true })
    await sleep(800)
    expect(dialogs).toEqual(['beforeunload'])
    expect(page.isClosed()).toBe(true)
  } finally {
    await d.context.close()
  }
})

test('C2 back control on every non-home screen: label, destination and confirmation per status (docs/ux.md §12.1)', async ({ browser }) => {
  test.setTimeout(180_000)
  const api = await apiUser()
  const room = await createRoomApi(api, 'Navegação QA', { ...roomCfg({ auto_pause_on_win: false }), theme: 'natal' })
  const host = await hostDevice(browser, room.code, room.host_key)
  const player = await newDevice(browser, 'Lia', 'mobile')
  const visitor = await newDevice(browser, 'visitor', 'mobile')
  const tv = await newDevice(browser, 'tv', 'desktop')
  const P = player.page
  const H = host.page
  const PANEL = new RegExp(`#/sala/${room.code}/organizar$`)
  try {
    // ---- screens outside a room ---------------------------------------------------------
    await visitor.page.goto(url('/criar'))
    await back(visitor.page, 'criar', 'Início', HOME)
    await visitor.page.goto(url('/recuperar'))
    await expect(visitor.page.getByRole('heading', { level: 1 })).toBeVisible()
    await back(visitor.page, 'recuperar', 'Início', HOME)
    // 404 and unknown room: documented control is "Voltar ao início" (no header back)
    await visitor.page.goto(url('/pagina-que-nao-existe'))
    await expect(visitor.page.getByText('Página não encontrada')).toBeVisible()
    await visitor.page.getByRole('link', { name: 'Voltar ao início' }).click()
    await expect(visitor.page).toHaveURL(HOME)
    rows.push('404 | Voltar ao início | #/ | — | (link)')
    const missing = await unusedCode()
    await visitor.page.goto(url(`/sala/${missing}`))
    await expect(visitor.page.getByRole('heading', { name: 'Sala não encontrada' })).toBeVisible()
    await visitor.page.getByRole('link', { name: 'Voltar ao início' }).click()
    await expect(visitor.page).toHaveURL(HOME)
    rows.push('sala inexistente | Voltar ao início | #/ | — | (link)')

    // ---- join screen (not a member) and claim-host screen ---------------------------------
    await visitor.page.goto(url(`/sala/${room.code}`))
    await expect(visitor.page.getByRole('button', { name: 'Entrar no bingo' })).toBeVisible()
    await back(visitor.page, 'convite (visitante)', 'Início', HOME)
    await visitor.page.goto(url(`/sala/${room.code}/organizar`))
    await expect(visitor.page.getByRole('heading', { name: 'Recuperar acesso de organizador' })).toBeVisible()
    await visitor.page.getByRole('link', { name: 'Sou jogador' }).click()
    await expect(visitor.page).toHaveURL(new RegExp(`#/sala/${room.code}$`))
    await visitor.page.goto(url(`/sala/${room.code}/organizar`))
    await back(visitor.page, 'pedir a chave', 'Início', HOME)

    // ---- organizer opening the invite (not a player) → ‹ Painel --------------------------------
    await H.goto(url(`/sala/${room.code}`))
    await expect(H.getByRole('button', { name: 'Entrar no bingo' })).toBeVisible()
    await back(H, 'convite (organizador)', 'Painel', PANEL)

    // ---- player lobby: confirm, "Ficar" stays ------------------------------------------------
    await joinUI(P, url(`/sala/${room.code}`), 'Lia')
    await back(P, 'jogador (lobby)', 'Sair da sala', HOME, { title: 'Sair da sala?', stay: 'Ficar', go: 'Sair da sala' })

    // ---- host lobby: no confirmation ---------------------------------------------------------
    await expect(H.getByRole('button', { name: 'Começar partida' })).toBeVisible()
    await back(H, 'painel (lobby)', 'Início', HOME)
    await H.goto(url(`/sala/${room.code}/organizar`))

    // ---- "Editar etapas e tema": clean → panel; dirty → asks --------------------------------------
    await H.getByRole('button', { name: 'Editar etapas e tema' }).click()
    await expect(H).toHaveURL(/organizar\?etapas$/)
    await back(H, 'editar etapas e tema (limpo)', 'Painel', PANEL)
    await expect(H.getByRole('button', { name: 'Começar partida' })).toBeVisible()
    await H.getByRole('button', { name: 'Editar etapas e tema' }).click()
    await H.getByRole('radio', { name: 'Aniversário', exact: true }).check()
    await H.getByRole('button', { name: 'Cancelar' }).click()
    const dlg = H.getByRole('dialog')
    await expect(dlg.getByRole('heading', { name: 'Descartar as alterações?' })).toBeVisible()
    await dlg.getByRole('button', { name: 'Voltar a editar' }).click()
    await expect(H.getByRole('radio', { name: 'Aniversário', exact: true })).toBeChecked()
    await back(H, 'editar etapas e tema (mudou)', 'Painel', PANEL, {
      title: 'Descartar as alterações?',
      stay: 'Voltar a editar',
      go: 'Descartar',
    })
    expect((await q<{ theme: string }>('select theme from public.rooms where code = $1', [room.code]))[0].theme).toBe('natal')
    await expect.poll(() => H.evaluate(() => document.documentElement.dataset.theme)).toBe('natal')

    // ---- key screen opened from the panel → ‹ Painel, no guard ---------------------------------
    await H.getByRole('link', { name: 'Ver chave do organizador' }).click()
    await expect(H.getByTestId('host-key')).toBeVisible()
    await back(H, 'chave (pelo painel)', 'Painel', PANEL)

    // ---- TV: viewer → "Sair da TV" → home; organizer → "Painel" --------------------------------
    await tv.page.goto(url(`/sala/${room.code}/tv?k=${room.viewer_key}`))
    await expect(tv.page.getByTestId('tv-code')).toBeVisible()
    const tvBack = tv.page.getByRole('link', { name: 'Sair da TV' })
    await expect(tvBack).toBeVisible()
    const tvTestId = await tv.page.getByTestId('back-button').count()
    await tvBack.click()
    await expect(tv.page).toHaveURL(HOME)
    rows.push(`TV (TV) | ‹ Sair da TV (footer link; data-testid=back-button: ${tvTestId ? 'yes' : 'NO'}) | #/ | — | link`)
    await H.goto(url(`/sala/${room.code}/tv?k=${room.viewer_key}`))
    await expect(H.getByTestId('tv-code')).toBeVisible()
    await H.getByRole('link', { name: 'Painel' }).click()
    await expect(H).toHaveURL(PANEL)
    rows.push('TV (organizador) | ‹ Painel | painel | — | link')

    // ---- running ------------------------------------------------------------------------------
    await rpc(api, 'start_game', { p_room_id: room.room_id })
    await drawApi(api, room.room_id)
    await P.goto(url(`/sala/${room.code}`))
    await expect(P.getByTestId('draw-count')).toHaveText('Bola 1 de 75')
    await back(P, 'jogador (em jogo)', 'Sair da sala', HOME, { title: 'Sair da sala?', stay: 'Ficar', go: 'Sair da sala' })
    await expect(H.getByTestId('host-draw-count')).toHaveText(/Bola 1 de 75/)
    await back(H, 'painel (em jogo)', 'Início', HOME, { title: 'Voltar ao início?', stay: 'Ficar no painel', go: 'Ir para o início' })
    // "Editar etapas e tema" is not offered once the game started; ?etapas by hand shows read-only
    await H.goto(url(`/sala/${room.code}/organizar`))
    await expect(H.getByRole('button', { name: 'Editar etapas e tema' })).toHaveCount(0)

    // ---- paused --------------------------------------------------------------------------------
    await rpc(api, 'pause_game', { p_room_id: room.room_id })
    await expect(H.getByRole('button', { name: 'Retomar sorteio' })).toBeVisible()
    await back(H, 'painel (pausa)', 'Início', HOME, { title: 'Voltar ao início?', stay: 'Ficar no painel', go: 'Ir para o início' })
    await P.goto(url(`/sala/${room.code}`))
    await expect(P.getByText('Jogo pausado pelo organizador.')).toBeVisible()
    await back(P, 'jogador (pausa)', 'Sair da sala', HOME, { title: 'Sair da sala?', stay: 'Ficar', go: 'Sair da sala' })

    // ---- finished: no confirmation -----------------------------------------------------------
    await rpc(api, 'finish_game', { p_room_id: room.room_id })
    await P.goto(url(`/sala/${room.code}`))
    await expect(P.getByRole('heading', { name: 'Partida encerrada' })).toBeVisible()
    await expect(P.getByRole('link', { name: 'Voltar ao início' })).toBeVisible()
    await back(P, 'jogador (encerrada)', 'Sair da sala', HOME)
    await H.goto(url(`/sala/${room.code}/organizar`))
    await expect(H.getByText('Partida encerrada').first()).toBeVisible()
    await back(H, 'painel (encerrada)', 'Início', HOME)
    // a newcomer on a finished room: error screen with a way out
    await visitor.page.goto(url(`/sala/${room.code}`))
    await expect(visitor.page.getByText('Esta partida já acabou')).toBeVisible()
    await visitor.page.getByRole('link', { name: 'Voltar ao início' }).click()
    await expect(visitor.page).toHaveURL(HOME)
    rows.push('convite (encerrada) | Voltar ao início | #/ | — | (link)')

    console.info(`[metrics] back controls (screen | control | destination | confirmation | size):\n${rows.join('\n')}`)
  } finally {
    for (const d of [host, player, visitor, tv]) await d.context.close()
  }
})

test('C3 key screen: "Você guardou a chave?" until copied or "Guardei"; beforeunload while not saved', async ({ browser }) => {
  const d = await newDevice(browser, 'org', 'desktop')
  await d.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://127.0.0.1:4173' })
  try {
    const page = d.page
    await page.goto(url('/criar'))
    await page.getByLabel('Nome da sala').fill('Chave QA')
    await page.getByRole('button', { name: 'Criar sala' }).click()
    await page.waitForURL(/#\/sala\/[A-Z0-9]{6}\/chave/)
    const code = page.url().match(/sala\/([A-Z0-9]{6})/)![1]
    const key = (await page.getByTestId('host-key').textContent())!.replace(/[\s-]+/g, '')
    await expect(page.getByRole('button', { name: 'Continuar para a sala' })).toBeDisabled()
    // (a) back → asks; "Voltar e guardar" stays
    await page.getByTestId('back-button').click()
    const dlg = page.getByRole('dialog')
    await expect(dlg.getByRole('heading', { name: 'Você guardou a chave?' })).toBeVisible()
    await dlg.getByRole('button', { name: 'Voltar e guardar' }).click()
    await expect(page).toHaveURL(/\/chave$/)
    await expect(page.getByTestId('host-key')).toBeVisible()
    // (b) native warning on reload while not saved
    const dialogs: string[] = []
    page.on('dialog', (dl) => {
      dialogs.push(dl.type())
      void dl.accept()
    })
    await page.reload()
    await expect(page.getByTestId('host-key')).toBeVisible()
    expect(dialogs).toEqual(['beforeunload'])
    // (c) back → "Sair sem guardar" → home
    await page.getByTestId('back-button').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Sair sem guardar' }).click()
    await expect(page).toHaveURL(HOME)
    // (e) key page again → "Copiar chave" → back leaves without asking; clipboard has the key
    await page.goto(url(`/sala/${code}/chave`))
    await expect(page.getByRole('switch', { name: 'Guardei a chave em lugar seguro' })).toHaveAttribute('aria-checked', 'false')
    await page.getByRole('button', { name: 'Copiar chave' }).click()
    await expect(page.getByText('Chave copiada!')).toBeVisible()
    expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/[\s-]+/g, '')).toBe(key)
    await back(page, 'chave (após copiar)', 'Início', HOME)
    // (d) a fresh tab on the key page → "Guardei" → back leaves without asking
    {
      const p2 = await d.context.newPage()
      await p2.goto(url(`/sala/${code}/chave`))
      await expect(p2.getByRole('switch', { name: 'Guardei a chave em lugar seguro' })).toHaveAttribute('aria-checked', 'false')
      await p2.getByTestId('back-button').click()
      await expect(p2.getByRole('dialog').getByRole('heading', { name: 'Você guardou a chave?' })).toBeVisible()
      await p2.getByRole('dialog').getByRole('button', { name: 'Voltar e guardar' }).click()
      await p2.getByLabel('Guardei a chave em lugar seguro').click()
      await expect(p2.getByRole('button', { name: 'Continuar para a sala' })).toBeEnabled()
      await back(p2, 'chave (após "Guardei")', 'Início', HOME)
      await p2.close()
    }
    // (f) "Continuar para a sala" replaces the key screen in history
    await page.goto(url(`/sala/${code}/chave`))
    // Observation O-D3: after "Guardei" + "‹ Início", reopening the key screen in the same tab by URL shows
    // the switch already on (state survives); only reachable through history/URL, so just make sure it is on.
    const sw = page.getByRole('switch', { name: 'Guardei a chave em lugar seguro' })
    if ((await sw.getAttribute('aria-checked')) !== 'true') await sw.click()
    await expect(sw).toHaveAttribute('aria-checked', 'true')
    await page.getByRole('button', { name: 'Continuar para a sala' }).click({ timeout: 10_000 })
    await expect(page).toHaveURL(new RegExp(`#/sala/${code}/organizar$`))
    await page.goBack({ timeout: 10_000 })
    await expect(page).not.toHaveURL(/\/chave$/)
    expect(dialogs).toEqual(['beforeunload'])
  } finally {
    await d.context.close()
  }
})

test('C4 player "Sair da sala" → home; back via "Minhas salas" and via the invite link with the SAME cards (no new player)', async ({
  browser,
}) => {
  const api = await apiUser()
  const room = await createRoomApi(api, 'Volta jogador QA', roomCfg({ cards_per_player: 2, auto_pause_on_win: false }))
  const p = await newDevice(browser, 'Rui', 'mobile')
  try {
    const page = p.page
    await joinUI(page, url(`/sala/${room.code}`), 'Rui')
    const cards0 = (await cardCells(page)).map((c) => c.number)
    expect(cards0).toEqual((await dbCards(room.room_id, 'Rui')).flat())
    await rpc(api, 'start_game', { p_room_id: room.room_id })
    for (let i = 0; i < 3; i++) await drawApi(api, room.room_id)
    await expect(page.getByTestId('draw-count')).toHaveText('Bola 3 de 75')
    // leave
    await page.getByTestId('back-button').click()
    const dlg = page.getByRole('dialog')
    await expect(dlg).toContainText('Você continua na partida, com as mesmas cartelas')
    await dlg.getByRole('button', { name: 'Sair da sala', exact: true }).click()
    await expect(page).toHaveURL(HOME)
    // back through "Minhas salas"
    const mine = page.getByRole('region', { name: 'Minhas salas' }).or(page.locator('section[aria-labelledby="my-rooms"]'))
    const link = mine.getByRole('link', { name: new RegExp(room.code) })
    await expect(link).toBeVisible()
    await expect(link).toContainText('Jogador')
    await link.click()
    await expect(page).toHaveURL(new RegExp(`#/sala/${room.code}$`))
    await expect(page.getByTestId('draw-count')).toHaveText('Bola 3 de 75')
    expect((await cardCells(page)).map((c) => c.number), 'same cards via Minhas salas').toEqual(cards0)
    // leave again, back via the invite link: no join form, same cards
    await page.getByTestId('back-button').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Sair da sala', exact: true }).click()
    await expect(page).toHaveURL(HOME)
    await page.goto(url(`/sala/${room.code}`))
    await expect(page.getByTestId('draw-count')).toHaveText('Bola 3 de 75')
    await expect(page.getByRole('button', { name: 'Entrar no bingo' })).toHaveCount(0)
    expect((await cardCells(page)).map((c) => c.number), 'same cards via the invite link').toEqual(cards0)
    expect(await q(`select count(*)::int n from public.players where room_id = $1`, [room.room_id])).toEqual([{ n: 1 }])
    expect((await dbCards(room.room_id, 'Rui')).flat()).toEqual(cards0)
  } finally {
    await p.context.close()
  }
})

test('C5 host leaves a running game → confirm → home → back to the panel via "Minhas salas" with the game intact', async ({ browser }) => {
  const api = await apiUser()
  const room = await createRoomApi(api, 'Volta organizador QA', roomCfg({ auto_pause_on_win: false }))
  const pl = await apiUser()
  await rpc(pl, 'join_room', { p_code: room.code, p_name: 'Bia' })
  const host = await hostDevice(browser, room.code, room.host_key)
  try {
    const H = host.page
    await H.getByRole('button', { name: 'Começar partida' }).click()
    for (let i = 1; i <= 3; i++) {
      await H.getByRole('button', { name: 'Sortear próximo número' }).click()
      await expect(H.getByTestId('host-draw-count')).toHaveText(new RegExp(`Bola ${i} de 75`))
      await sleep(700) // double-tap guard re-enables 600 ms after the response
    }
    const drawsBefore = await dbDraws(room.room_id)
    await H.getByTestId('back-button').click()
    const dlg = H.getByRole('dialog')
    await expect(dlg.getByRole('heading', { name: 'Voltar ao início?' })).toBeVisible()
    await expect(dlg).toContainText('A partida continua aberta')
    await dlg.getByRole('button', { name: 'Ir para o início' }).click()
    await expect(H).toHaveURL(HOME)
    expect((await q<{ status: string }>('select status from public.rooms where id = $1', [room.room_id]))[0].status).toBe('running')
    const link = H.locator('section[aria-labelledby="my-rooms"]').getByRole('link', { name: new RegExp(room.code) })
    await expect(link).toContainText('Organizador')
    await link.click()
    await expect(H).toHaveURL(new RegExp(`#/sala/${room.code}/organizar$`))
    await expect(H.getByTestId('host-draw-count')).toHaveText(/Bola 3 de 75/)
    expect(await dbDraws(room.room_id)).toEqual(drawsBefore)
    await H.getByRole('button', { name: 'Sortear próximo número' }).click()
    await expect(H.getByTestId('host-draw-count')).toHaveText(/Bola 4 de 75/)
    expect((await dbDraws(room.room_id)).slice(0, 3)).toEqual(drawsBefore)
  } finally {
    await host.context.close()
  }
})

test('C6 browser back from "Editar etapas e tema" (?etapas) returns to the panel; forward reopens it', async ({ browser }) => {
  const api = await apiUser()
  const room = await createRoomApi(api, 'Voltar etapas QA', { ...roomCfg(), theme: 'pascoa' })
  const host = await hostDevice(browser, room.code, room.host_key)
  try {
    const H = host.page
    await H.getByRole('button', { name: 'Editar etapas e tema' }).click()
    await expect(H.getByRole('heading', { name: 'Editar etapas e tema' })).toBeVisible()
    await expect(H).toHaveURL(/organizar\?etapas$/)
    await H.goBack()
    await expect(H).toHaveURL(new RegExp(`#/sala/${room.code}/organizar$`))
    await expect(H.getByRole('button', { name: 'Começar partida' })).toBeVisible()
    await expect(H.getByRole('heading', { name: 'Editar etapas e tema' })).toHaveCount(0)
    await H.goForward()
    await expect(H.getByRole('heading', { name: 'Editar etapas e tema' })).toBeVisible()
    // dirty edit + browser back: cannot be blocked with HashRouter (documented) → panel, nothing saved
    await H.getByRole('radio', { name: 'Verão', exact: true }).check()
    await expect.poll(() => H.evaluate(() => document.documentElement.dataset.theme)).toBe('verao')
    await H.goBack()
    await expect(H.getByRole('button', { name: 'Começar partida' })).toBeVisible()
    await expect.poll(() => H.evaluate(() => document.documentElement.dataset.theme)).toBe('pascoa')
    expect((await q<{ theme: string }>('select theme from public.rooms where code = $1', [room.code]))[0].theme).toBe('pascoa')
  } finally {
    await host.context.close()
  }
})

test('C7 loading screens offer "Voltar ao início" after 8 s when the room RPC hangs (player snapshot, TV lookup)', async ({ browser }) => {
  test.setTimeout(90_000)
  const api = await apiUser()
  const room = await createRoomApi(api, 'Carregando QA', roomCfg())
  const p = await newDevice(browser, 'Ivo', 'mobile')
  const tv = await newDevice(browser, 'tv', 'desktop')
  try {
    await joinUI(p.page, url(`/sala/${room.code}`), 'Ivo')
    await p.page.route('**/rest/v1/rpc/get_room_state', () => {
      /* never answers */
    })
    const t0 = Date.now()
    await p.page.reload()
    await expect(p.page.getByText('Entrando na sala…')).toBeVisible()
    await sleep(Math.max(0, 6000 - (Date.now() - t0)))
    await expect(p.page.getByTestId('loading-escape'), 'not before 8 s').toHaveCount(0)
    await expect(p.page.getByTestId('loading-escape')).toBeVisible({ timeout: 6000 })
    const playerMs = Date.now() - t0
    await p.page.getByTestId('loading-escape').getByRole('link', { name: 'Voltar ao início' }).click()
    await expect(p.page).toHaveURL(HOME)
    await expect(p.page.getByRole('link', { name: 'Criar uma sala' })).toBeVisible()

    await tv.page.route('**/rest/v1/rpc/get_room_by_code', () => {})
    const t1 = Date.now()
    await tv.page.goto(url(`/sala/${room.code}/tv?k=${room.viewer_key}`))
    await expect(tv.page.getByText('Carregando a sala…')).toBeVisible()
    await expect(tv.page.getByTestId('loading-escape')).toBeVisible({ timeout: 12_000 })
    const tvMs = Date.now() - t1
    expect(tvMs).toBeGreaterThanOrEqual(7_500)
    await tv.page.getByTestId('loading-escape').getByRole('link', { name: 'Voltar ao início' }).click()
    await expect(tv.page).toHaveURL(HOME)
    console.info(`[metrics] loading escape visible after: player ${playerMs} ms, TV ${tvMs} ms`)
    expect(await roomIdOf(room.code)).toBe(room.room_id)
  } finally {
    await p.context.close()
    await tv.context.close()
  }
})

test('regression (D-BUG-5): player in room A who opens the invite of room B in the same tab sees room B', async ({ browser }) => {
  // Minimal repro: join A through its invite; then open B's invite in the same tab (address bar / link with
  // only the #hash changing). PlayerPage keeps its `joined` state (room A id) across the :code change.
  const api = await apiUser()
  const a = await createRoomApi(api, 'Sala A do QA', roomCfg())
  const b = await createRoomApi(api, 'Sala B do QA', roomCfg())
  const p = await newDevice(browser, 'Juju', 'mobile')
  try {
    await joinUI(p.page, url(`/sala/${a.code}`), 'Juju')
    await p.page.goto(url(`/sala/${b.code}`))
    await expect(p.page).toHaveURL(new RegExp(`#/sala/${b.code}$`))
    // expected: B's invite (join form with B's name); actual: A's lobby stays on screen
    await expect(p.page.getByTestId('room-name')).toHaveText('Sala B do QA', { timeout: 8000 })
  } finally {
    await p.context.close()
  }
})
