/**
 * E2E Fase C (25/12) — Agente 05 (QA). New UI of commit 8d1286c + migration
 * 20261225000100:
 *  1. preset selection regression ("Só cartela cheia" after toggling options) and
 *     a full-card-only game where corners/lines never pay;
 *  2. manual marking end to end (host + 2 players, one Pixel 7, + TV);
 *  3. stuck-stage regression via the UI (preset Natal, 2 players, auto-pause off);
 *  4. sounds (Web Audio, no files; mute; TV "Ativar som"; not persisted).
 */
import { expect, test, type Page } from '@playwright/test'
import {
  apiUser,
  AUDIO_PROBE,
  cardCells,
  closeDb,
  createRoomUI,
  dbCards,
  dbDraws,
  drawApi,
  drawUI,
  expectConverged,
  joinUI,
  newDevice,
  q,
  roomIdOf,
  rpc,
  sleep,
  soundsPlayed,
  storageSnapshot,
  submitCreateUI,
  url,
  type Device,
} from './helpers'

test.afterAll(async () => {
  await closeDb()
})

const CORNERS = [0, 4, 20, 24]
const covers = (numbers: number[], drawn: Set<number>, cells: number[]) => cells.every((i) => i === 12 || drawn.has(numbers[i]))
const ALL = Array.from({ length: 25 }, (_, i) => i)
const LINES = [0, 1, 2, 3, 4].map((r) => [0, 1, 2, 3, 4].map((c) => r * 5 + c))

async function onlyAuthInStorage(d: Device) {
  const s = await storageSnapshot(d.page)
  expect(Object.keys(s.ls).filter((k) => !k.startsWith('sb-')), `${d.label}: localStorage keys`).toEqual([])
  expect(Object.keys(s.ss).filter((k) => !k.startsWith('sb-')), `${d.label}: sessionStorage keys`).toEqual([])
  for (const v of [...Object.values(s.ls), ...Object.values(s.ss)]) {
    expect(/marked|mask|draws|cards|numbers/.test(v), `${d.label}: storage value looks like game state`).toBe(false)
  }
  expect(s.idb).toEqual([])
  expect(s.cacheKeys).toEqual([])
  expect(s.sw).toBe(0)
}

test('preset regression: after toggling options "Só cartela cheia" applies at once (no dialog); only full cards pay', async ({ browser }) => {
  test.setTimeout(240_000)
  const host = await newDevice(browser, 'host', 'desktop')
  const player = await newDevice(browser, 'Bia', 'mobile')
  try {
    const page = host.page
    await page.goto(url('/criar'))
    await page.getByLabel('Nome da sala').fill('Só cartela cheia E2E')
    await expect(page.locator('[data-preset="natal"]')).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('switch', { name: 'Pausar quando alguém ganhar' }).click()
    await page.getByRole('switch', { name: 'Entrar depois do início' }).click()
    await page.getByRole('button', { name: 'Aumentar cartelas por jogador' }).click()
    await expect(page.getByRole('switch', { name: 'Pausar quando alguém ganhar' })).toHaveAttribute('aria-checked', 'false')

    await page.getByRole('button', { name: 'Só cartela cheia' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText('Trocar as etapas?')).toHaveCount(0)
    await expect(page.locator('[data-testid^="stage-"]')).toHaveCount(1)
    await expect(page.locator('[data-preset="cheia"]')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('[data-preset="natal"]')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('preset-current')).toHaveText('Vai ser jogado: Só cartela cheia (1 etapa)')
    // the options toggled before are kept
    await expect(page.getByRole('switch', { name: 'Pausar quando alguém ganhar' })).toHaveAttribute('aria-checked', 'false')
    await expect(page.getByRole('switch', { name: 'Entrar depois do início' })).toHaveAttribute('aria-checked', 'true')

    const room = await submitCreateUI(page)
    const roomId = await roomIdOf(room.code)
    const st = await q<{ pattern_key: string; winners_quota: number }>(
      'select pattern_key, winners_quota from public.stages where room_id = $1 order by position',
      [roomId],
    )
    expect(st).toEqual([{ pattern_key: 'full', winners_quota: 1 }])
    const rm = await q('select auto_pause_on_win, allow_late_join, cards_per_player, manual_marking from public.rooms where id = $1', [roomId])
    expect(rm).toEqual([{ auto_pause_on_win: false, allow_late_join: true, cards_per_player: 2, manual_marking: false }])

    // play: 1 UI player + 3 API players (8 cards)
    await joinUI(player.page, room.invite, 'Bia')
    for (const n of ['Caio', 'Dani', 'Enzo']) await rpc(await apiUser(), 'join_room', { p_code: room.code, p_name: n })
    await page.getByRole('button', { name: 'Começar partida' }).click()
    const cards = (await q<{ numbers: number[]; player: string }>(
      'select c.numbers, p.name player from public.cards c join public.players p on p.id = c.player_id where c.room_id = $1',
      [roomId],
    ))
    expect(cards).toHaveLength(8)
    let cornersNoPrize = 0
    let lineNoPrize = 0
    let finishedAt = 0
    for (let i = 0; i < 75; i++) {
      const shown = await drawUI(page)
      const drawn = new Set(await dbDraws(roomId))
      const winners = await q<{ name: string; draw_seq: number }>(
        'select p.name, w.draw_seq from public.winners w join public.players p on p.id = w.player_id where w.room_id = $1',
        [roomId],
      )
      const full = cards.filter((c) => covers(c.numbers, drawn, ALL))
      if (full.length === 0) {
        expect(winners, `winner at ball ${shown.seq} without any full card`).toEqual([])
        if (cards.some((c) => covers(c.numbers, drawn, CORNERS))) cornersNoPrize++
        if (cards.some((c) => LINES.some((l) => covers(c.numbers, drawn, l)))) lineNoPrize++
        continue
      }
      expect(winners.map((w) => w.name).sort()).toEqual([...new Set(full.map((c) => c.player))].sort())
      expect(winners.every((w) => w.draw_seq === shown.seq)).toBe(true)
      finishedAt = shown.seq
      break
    }
    expect(finishedAt).toBeGreaterThan(0)
    expect(cornersNoPrize).toBeGreaterThan(0)
    expect(lineNoPrize).toBeGreaterThan(0)
    await expect(page.getByText('Partida encerrada')).toBeVisible()
    await expect(player.page.getByRole('heading', { name: 'Partida encerrada' })).toBeVisible()
    console.info(`[E2E-1] corners complete without prize on ${cornersNoPrize} draws, a line on ${lineNoPrize}; first full card at ball ${finishedAt}`)
    expect([...host.errors, ...player.errors]).toEqual([])
  } finally {
    await host.context.close()
    await player.context.close()
  }
})

test('manual marking end to end: no stamps until marked, undrawn tap refused, DB-confirmed marks, only markers win, unmark keeps prize, reload keeps marks, no storage', async ({
  browser,
}) => {
  test.setTimeout(240_000)
  const host = await newDevice(browser, 'host', 'desktop')
  const lia = await newDevice(browser, 'Lia', 'mobile')
  const mel = await newDevice(browser, 'Mel', 'desktop')
  const tv = await newDevice(browser, 'tv', 'desktop')
  try {
    // stages: "Cantinho" (custom: top-left cell only) → line ×3 → full; manual marking ON
    const room = await createRoomUI(host.page, 'Marcação manual E2E', { manual: true })
    const roomId = await roomIdOf(room.code)
    expect((await q('select manual_marking from public.rooms where id = $1', [roomId]))[0]).toEqual({ manual_marking: true })
    await joinUI(lia.page, room.invite, 'Lia')
    await joinUI(mel.page, room.invite, 'Mel')
    await tv.page.goto(room.tvLink)
    await expect(tv.page.getByTestId('tv-code')).toHaveText(room.code, { timeout: 20_000 })
    for (const d of [lia, mel]) {
      await expect(d.page.locator('[data-testid="cards"] [data-slot="bingo-card"]')).toHaveAttribute('data-mode', 'manual')
      await expect(d.page.getByTestId('manual-hint')).toBeVisible()
    }
    const [liaCard] = await dbCards(roomId, 'Lia')
    const [melCard] = await dbCards(roomId, 'Mel')
    const liaCardId = (await q<{ id: string }>(
      `select c.id from public.cards c join public.players p on p.id = c.player_id where c.room_id = $1 and p.name = 'Lia'`,
      [roomId],
    ))[0].id
    const liaMask = async () => (await q<{ m: number }>('select marked_mask m from public.cards where id = $1', [liaCardId]))[0].m

    await host.page.getByRole('button', { name: 'Começar partida' }).click()
    await expect(lia.page.locator('[data-testid="cards"] [data-slot="bingo-card"]')).toHaveAttribute('data-interactive', 'true')
    // draw until both top-left numbers are out, Lia has another drawn cell and an undrawn one
    let drawn = new Set<number>()
    const otherDrawn = () => liaCard.findIndex((n, i) => i !== 0 && i !== 12 && drawn.has(n))
    // (manual mode: draws never create winners; at most 74 balls so the room keeps running)
    // The number of balls needed is random (up to 74), so after one draw through the UI the
    // rest goes through the API as a co-host (claim_host): drawing 70 balls through the UI
    // could exceed the test timeout on a slow runner. UI drawing is covered by game.spec.ts.
    await drawUI(host.page)
    const apiHost = await apiUser()
    await rpc(apiHost, 'claim_host', { p_code: room.code, p_host_key: room.hostKey })
    drawn = new Set(await dbDraws(roomId))
    for (let i = 1; i < 74; i++) {
      if (drawn.has(liaCard[0]) && drawn.has(melCard[0]) && otherDrawn() > 0) break
      await drawApi(apiHost, roomId)
      drawn = new Set(await dbDraws(roomId))
      if (drawn.has(liaCard[0]) && drawn.has(melCard[0]) && otherDrawn() > 0) break
    }
    expect(drawn.has(liaCard[0]) && drawn.has(melCard[0]) && otherDrawn() > 0, 'scenario reached').toBe(true)
    const db = await dbDraws(roomId)
    await expectConverged([host.page, lia.page, mel.page, tv.page], { seq: db.length, last: db[db.length - 1] })

    // nothing is stamped although numbers are out; drawn cells are flagged data-drawn and stay open
    for (const d of [lia, mel]) {
      await expect(d.page.locator('[data-testid="cards"] [data-slot="stamp"]')).toHaveCount(0)
      const cells = await cardCells(d.page)
      for (const c of cells) expect(c.state, `${d.label} ${c.number}`).toBe(c.number === 0 ? 'free' : 'open')
      await expect(d.page.locator('[data-testid="cards"] [role="cell"][data-drawn="true"]')).toHaveCount(
        (d === lia ? liaCard : melCard).filter((n) => n !== 0 && drawn.has(n)).length,
      )
      await expect(d.page.locator('[data-last]')).toHaveCount(0) // no "last number" ring in manual mode
    }
    expect(await q('select 1 from public.winners where room_id = $1', [roomId]), 'nobody wins without marking').toEqual([])

    const cell = (d: Device, i: number) => d.page.locator(`[data-testid="cards"] [role="cell"][data-index="${i}"]`)
    const btn = (d: Device, i: number) => cell(d, i).locator('[data-slot="cell-button"]')

    // tap an undrawn number → toast, stays open, DB untouched
    const undrawn = liaCard.findIndex((n, i) => i !== 12 && !drawn.has(n))
    await btn(lia, undrawn).click()
    await expect(lia.page.getByText('Esse número ainda não saiu.')).toBeVisible()
    await expect(cell(lia, undrawn)).toHaveAttribute('data-state', 'open')
    expect(await liaMask()).toBe(4096)

    // mark a drawn number: pending (no optimistic stamp) until the DB answers, then marked
    const k = otherDrawn()
    await lia.page.route('**/rest/v1/rpc/mark_cell', async (route) => {
      await sleep(1500)
      await route.continue()
    })
    await btn(lia, k).click()
    await expect(cell(lia, k)).toHaveAttribute('data-pending', 'true')
    await expect(cell(lia, k)).toHaveAttribute('data-state', 'open')
    await expect(cell(lia, k).locator('[data-slot="stamp"]')).toHaveCount(0)
    await expect(cell(lia, k)).toHaveAttribute('data-state', 'marked', { timeout: 10_000 })
    await expect(btn(lia, k)).toHaveAttribute('aria-pressed', 'true')
    await lia.page.unroute('**/rest/v1/rpc/mark_cell')
    expect(await liaMask()).toBe(4096 | (1 << k))
    expect(await q('select 1 from public.winners where room_id = $1', [roomId])).toEqual([])

    // Lia marks the top-left cell → wins at once; Mel (top-left drawn, never marked) does not
    await btn(lia, 0).click()
    await expect(lia.page.getByTestId('you-won')).toHaveText('Você ganhou!', { timeout: 10_000 })
    const w = await q<{ name: string }>('select p.name from public.winners w join public.players p on p.id = w.player_id where w.room_id = $1', [roomId])
    expect(w).toEqual([{ name: 'Lia' }])
    await expect(mel.page.getByTestId('winner-banners')).toContainText('Lia')
    await expect(mel.page.getByTestId('you-won')).toHaveCount(0)
    await expect(host.page.getByTestId('winner-banners')).toContainText('Lia')
    await expect(tv.page.getByTestId('tv-winner')).toContainText('Lia')
    expect((await q<{ status: string }>('select status from public.rooms where id = $1', [roomId]))[0].status).toBe('paused')

    // unmark after winning (allowed while paused): prize kept
    await btn(lia, 0).click()
    await expect(cell(lia, 0)).toHaveAttribute('data-state', 'open')
    expect(await liaMask()).toBe(4096 | (1 << k))
    expect(await q('select 1 from public.winners where room_id = $1', [roomId])).toHaveLength(1)
    await expect(lia.page.getByTestId('you-won')).toHaveText('Você ganhou!')

    // reload: marks come back from the DB
    await lia.page.reload()
    await expect(cell(lia, k)).toHaveAttribute('data-state', 'marked', { timeout: 20_000 })
    await expect(cell(lia, 0)).toHaveAttribute('data-state', 'open')
    const marked = (await cardCells(lia.page)).filter((c) => c.state === 'marked').map((c) => c.number)
    expect(marked).toEqual([liaCard[k]])

    for (const d of [lia, mel, tv]) await onlyAuthInStorage(d)
    expect([host, lia, mel, tv].flatMap((d) => d.errors)).toEqual([])
  } finally {
    for (const d of [host, lia, mel, tv]) await d.context.close()
  }
})

test('stuck-stage regression via UI: preset Natal, 2 players, auto-pause off → all 4 stages played, game ends with the last stage', async ({
  browser,
}) => {
  test.setTimeout(240_000)
  const host = await newDevice(browser, 'host', 'desktop')
  try {
    const page = host.page
    await page.goto(url('/criar'))
    await page.getByLabel('Nome da sala').fill('Natal 2 jogadores')
    await expect(page.locator('[data-preset="natal"]')).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('switch', { name: 'Pausar quando alguém ganhar' }).click()
    await expect(page.getByTestId('preset-current')).toHaveText('Vai ser jogado: Padrão (4 etapas)') // renamed 26/12 (id natal kept)
    const room = await submitCreateUI(page)
    const roomId = await roomIdOf(room.code)
    for (const n of ['Fábio', 'Gabi']) await rpc(await apiUser(), 'join_room', { p_code: room.code, p_name: n })
    await expect(page.getByTestId('player-row')).toHaveCount(2, { timeout: 15_000 })
    await page.getByRole('button', { name: 'Começar partida' }).click()
    const seen = new Set<string>()
    let status = 'running'
    while (status === 'running') {
      await drawUI(page)
      const r = (await q<{ status: string; name: string | null }>(
        `select r.status, s.pattern_name name from public.rooms r left join public.stages s on s.id = r.current_stage_id where r.id = $1`,
        [roomId],
      ))[0]
      status = r.status
      if (status === 'running' && r.name) {
        await expect(page.getByTestId('current-stage')).toContainText(r.name)
        seen.add(r.name)
      }
    }
    const stages = await q<{ status: string; n: number }>(
      `select s.status, (select count(*)::int from public.winners w where w.stage_id = s.id) n
         from public.stages s where s.room_id = $1 order by s.position`,
      [roomId],
    )
    expect(status).toBe('finished')
    expect(stages.map((s) => s.status)).toEqual(['completed', 'completed', 'completed', 'completed'])
    expect(stages[0].n).toBe(2) // quota 3, only 2 players
    const fin = await q<{ reason: string; seq: number }>(
      `select details ->> 'reason' reason, (details ->> 'draw_seq')::int seq from public.audit_log where room_id = $1 and action = 'game_finished'`,
      [roomId],
    )
    expect(fin[0].reason).toBe('all_stages_completed')
    await expect(page.getByText('Partida encerrada')).toBeVisible()
    console.info(`[E2E-3] stages shown on the host panel while running: ${[...seen].join(' → ')}; finished at ball ${fin[0].seq}`)
    expect(host.errors).toEqual([])
  } finally {
    await host.context.close()
  }
})

test('sounds: one plim per draw, fanfare on the winner device, jingle elsewhere; mute silences; TV "Ativar som"; nothing fetched or persisted', async ({
  browser,
}) => {
  test.setTimeout(240_000)
  const devs: Device[] = []
  const media: string[] = []
  const mk = async (label: string, kind: 'desktop' | 'mobile') => {
    const d = await newDevice(browser, label, kind)
    await d.context.addInitScript(AUDIO_PROBE)
    d.page.on('request', (r) => {
      if (r.resourceType() === 'media' || /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)(\?|$)/i.test(r.url())) media.push(r.url())
    })
    devs.push(d)
    return d
  }
  try {
    const host = await mk('host', 'desktop')
    const ivo = await mk('Ivo', 'mobile')
    const jade = await mk('Jade', 'desktop')
    const tv = await mk('tv', 'desktop')
    const room = await createRoomUI(host.page, 'Sons E2E') // Cantinho (1 cell) first, auto-pause on
    const roomId = await roomIdOf(room.code)
    await joinUI(ivo.page, room.invite, 'Ivo')
    await joinUI(jade.page, room.invite, 'Jade')
    await tv.page.goto(room.tvLink)
    await expect(tv.page.getByTestId('tv-code')).toHaveText(room.code, { timeout: 20_000 })
    // TV asks for a tap to enable audio, then hides the button
    await expect(tv.page.getByTestId('tv-enable-sound')).toBeVisible()
    await tv.page.getByTestId('tv-enable-sound').click()
    await expect(tv.page.getByTestId('tv-enable-sound')).toHaveCount(0, { timeout: 5_000 })
    // players: any first tap unlocks audio
    for (const d of [ivo, jade]) await d.page.mouse.click(5, 5)
    await expect(jade.page.getByTestId('sound-toggle')).toHaveAttribute('aria-label', 'Desligar som')
    await host.page.getByRole('button', { name: 'Começar partida' }).click()
    const pages: Page[] = devs.map((d) => d.page)
    await expectConverged(pages, { seq: 0, last: null })
    for (const d of devs) expect(await soundsPlayed(d.page), `${d.label}: no sound before the first ball`).toEqual([])

    const expected = new Map(devs.map((d) => [d.label, [] as string[]]))
    const check = async () => {
      for (const d of devs) {
        await expect.poll(() => soundsPlayed(d.page), { timeout: 8_000, message: d.label }).toEqual(expected.get(d.label))
      }
    }
    let winners: string[] = []
    for (let i = 0; i < 75 && winners.length === 0; i++) {
      // Mute on the FIRST ball so the mute check always runs, even when the
      // 1-cell first stage is won on ball 1 or 2 (game pauses → loop ends).
      const muteNow = i === 0
      if (muteNow) {
        await jade.page.getByRole('button', { name: 'Desligar som' }).click()
        await expect(jade.page.getByTestId('sound-toggle')).toHaveAttribute('aria-label', 'Ligar som')
      }
      if (i === 1) await jade.page.getByRole('button', { name: 'Ligar som' }).click()
      const shown = await drawUI(host.page)
      await expectConverged(pages, shown)
      winners = (
        await q<{ name: string }>('select p.name from public.winners w join public.players p on p.id = w.player_id where w.room_id = $1', [roomId])
      ).map((r) => r.name)
      for (const d of devs) {
        if (d === jade && muteNow) continue
        expected.get(d.label)!.push(winners.length === 0 ? 'draw' : winners.includes(d.label) ? 'my_win' : 'winner')
      }
      await check()
      if (muteNow) {
        await sleep(1000)
        expect(await soundsPlayed(jade.page), 'muted device stays silent').toEqual(expected.get('Jade'))
      }
    }
    expect(winners.length).toBeGreaterThan(0)
    // The loop may end before the unmute step (winner on ball 1): unmute explicitly.
    const toggle = jade.page.getByTestId('sound-toggle')
    if ((await toggle.getAttribute('aria-label')) === 'Ligar som') await toggle.click()
    await expect(toggle).toHaveAttribute('aria-label', 'Desligar som')
    console.info(`[E2E-4] sounds per device: ${JSON.stringify(Object.fromEntries(expected))}`)

    // preference not persisted: a reload starts unmuted, nothing in storage
    await jade.page.getByRole('button', { name: 'Desligar som' }).click()
    await jade.page.reload()
    await expect(jade.page.getByTestId('sound-toggle')).toHaveAttribute('aria-label', 'Desligar som', { timeout: 20_000 })
    for (const d of [ivo, jade, tv]) await onlyAuthInStorage(d)
    expect(media, 'audio files fetched').toEqual([])
    expect(devs.flatMap((d) => d.errors)).toEqual([])
  } finally {
    for (const d of devs) await d.context.close()
  }
})
