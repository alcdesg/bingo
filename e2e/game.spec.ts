/**
 * E2E 1 — a full game in real browsers (Agente 05 — QA, phase B).
 *
 * Organizer (desktop) creates a 3-stage room incl. a custom pattern, sees the
 * host key, opens the panel; 5 players (Pixel 7 contexts = 5 anonymous users)
 * join through the invite link; the TV opens through the TV link; the host
 * starts and draws by clicking "Sortear". After EVERY draw all 7 screens must
 * show the same last ball and count, and every card cell's data-state must
 * match the drawn set read from the database. First winner → banners on host,
 * players and TV, "Você ganhou!" only for the winner, winning card shown;
 * resume; finish → summary everywhere.
 */
import { expect, test } from '@playwright/test'
import {
  cardCells,
  closeDb,
  createRoomUI,
  dbCards,
  dbDraws,
  drawUI,
  expectConverged,
  joinUI,
  newDevice,
  q,
  roomIdOf,
  type Device,
} from './helpers'

test.afterAll(async () => {
  await closeDb()
})

async function expectCardsMatch(players: Device[], names: string[], roomId: string) {
  const drawn = new Set(await dbDraws(roomId))
  for (const [i, d] of players.entries()) {
    const cells = await cardCells(d.page)
    const db = (await dbCards(roomId, names[i])).flat()
    expect(cells.map((c) => c.number), `${names[i]} card numbers = DB`).toEqual(db.map((n) => n))
    const bad = cells.filter((c) =>
      c.number === 0 ? c.state !== 'free' : c.state !== (drawn.has(c.number) ? 'drawn' : 'open'),
    )
    expect(bad, `${names[i]}: cells whose data-state disagrees with the DB draws`).toEqual([])
  }
}

test('full game: create (custom pattern) → 5 players + TV → draws in sync → winner everywhere → resume → finish', async ({
  browser,
}) => {
  test.setTimeout(240_000)
  const host = await newDevice(browser, 'host', 'desktop')
  const names = ['Ana', 'Beto', 'Carla', 'Duda', 'Edu']
  const players: Device[] = []
  let tv: Device | null = null
  try {
    // ---- organizer: create room, key screen, panel --------------------------------------
    const room = await createRoomUI(host.page, 'Bingo E2E da Família')
    expect(room.hostKey).toMatch(/^[0-9a-f-]{20,}$/)
    expect(room.invite).toContain(`#/sala/${room.code}`)
    const roomId = await roomIdOf(room.code)
    const stages = await q<{ position: number; pattern_key: string; masks: number[]; prize: string }>(
      'select position, pattern_key, masks, prize from public.stages where room_id = $1 order by position',
      [roomId],
    )
    expect(stages.map((s) => [s.pattern_key, s.prize])).toEqual([
      ['custom', 'Bombom'],
      ['line_h', 'Lembrancinha'],
      ['full', 'Prêmio principal'], // renamed 26/12 (neutral identity; was 'Cesta de Natal')
    ])
    expect(stages[0].masks.map(Number)).toEqual([1]) // only "Linha 1, coluna B"

    // ---- 5 players join through the invite link (mobile) -------------------------------
    for (const name of names) {
      const d = await newDevice(browser, name, 'mobile')
      await joinUI(d.page, room.invite, name)
      players.push(d)
    }
    await expect(host.page.getByTestId('player-row')).toHaveCount(5, { timeout: 15_000 })

    // ---- TV through the TV link ----------------------------------------------------------
    tv = await newDevice(browser, 'tv', 'desktop')
    await tv.page.goto(room.tvLink)
    await expect(tv.page.getByTestId('tv-code')).toHaveText(room.code, { timeout: 20_000 })

    // every player sees their own card(s) from the DB (lobby)
    await expectCardsMatch(players, names, roomId)

    // ---- start + draws -------------------------------------------------------------------
    await host.page.getByRole('button', { name: 'Começar partida' }).click()
    const pages = [host.page, ...players.map((p) => p.page), tv.page]
    await expectConverged(pages, { seq: 0, last: null })

    const latencies: number[] = []
    let winner: { player_name: string; player_id: string } | null = null
    // Several players can complete the 1-cell pattern on the same draw (shared B number):
    // that is a legitimate tie (tie_rule 'all'), so every one of them must see "Você ganhou!".
    let winnerNames = new Set<string>()
    for (let i = 0; i < 75 && !winner; i++) {
      const shown = await drawUI(host.page)
      const db = await dbDraws(roomId)
      expect(shown).toEqual({ seq: db.length, last: db[db.length - 1] })
      latencies.push(await expectConverged(pages, shown))
      const w = await q<{ player_name: string; player_id: string }>(
        `select p.name player_name, p.id player_id from public.winners w join public.players p on p.id = w.player_id
          where w.room_id = $1`,
        [roomId],
      )
      if (w.length) {
        winner = w[0]
        winnerNames = new Set(w.map((x) => x.player_name))
      }
    }
    expect(winner, 'a winner of the 1-cell custom stage').not.toBeNull()
    await expectCardsMatch(players, names, roomId)
    console.info(
      `[metrics] draws until first winner: ${latencies.length}; convergence on 7 screens after the host saw the ball: ` +
        `max ${Math.max(...latencies)} ms, median ${latencies.sort((a, b) => a - b)[latencies.length >> 1]} ms`,
    )

    // ---- winner announced everywhere -----------------------------------------------------
    const wi = names.indexOf(winner!.player_name)
    await expect(host.page.getByRole('button', { name: 'Continuar' })).toBeVisible()
    await expect(host.page.getByTestId('winner-banners')).toContainText(winner!.player_name)
    for (const [i, d] of players.entries()) {
      await expect(d.page.getByTestId('winner-banners')).toContainText(winner!.player_name)
      if (winnerNames.has(names[i])) await expect(d.page.getByTestId('you-won')).toHaveText('Você ganhou!')
      else await expect(d.page.getByTestId('you-won')).toHaveCount(0)
    }
    // winning cell highlighted on the winner's own card (top-left = custom mask bit 0)
    await expect(players[wi].page.locator('[data-testid="cards"] [role="cell"][data-index="0"]')).toHaveAttribute(
      'data-winning',
      'true',
    )
    await expect(tv.page.getByTestId('tv-winner')).toContainText(winner!.player_name)
    await expect(tv.page.getByTestId('tv-winner').locator('[data-slot="bingo-card"]')).toBeVisible()
    await host.page.getByTestId('winner-banners').getByRole('button', { name: 'Ver cartela' }).first().click()
    const dlg = host.page.getByRole('dialog')
    await expect(dlg.locator('[data-slot="bingo-card"] [data-winning]').first()).toBeVisible()
    await host.page.keyboard.press('Escape')
    await expect(dlg).toHaveCount(0)

    // ---- resume (next stage) + more draws ------------------------------------------------
    // Resuming activates the next stage and evaluates it at once: if some card already
    // completes the new pattern, the server legitimately pauses again (stage_won) or, on
    // the last stage, finishes the game. Keep resuming until the room is running.
    const roomState = async () =>
      (await q<{ status: string; version: string }>('select status, version from public.rooms where id = $1', [roomId]))[0]
    const resumeUntilRunning = async () => {
      for (let attempt = 0; attempt < 6; attempt++) {
        const before = await roomState()
        if (before.status !== 'paused') return before.status
        await host.page.getByRole('button', { name: /Continuar|Retomar sorteio/ }).first().click()
        await expect.poll(async () => (await roomState()).version, { timeout: 15_000 }).not.toBe(before.version)
      }
      return (await roomState()).status
    }
    let status = await resumeUntilRunning()
    for (let i = 0; i < 3 && status === 'running'; i++) {
      await expect(host.page.getByRole('button', { name: 'Sortear próximo número' })).toBeVisible()
      const shown = await drawUI(host.page)
      await expectConverged(pages, shown)
      status = await resumeUntilRunning()
    }
    if (status === 'running') await expect(tv.page.getByTestId('tv-winner')).toHaveCount(0)
    await expectCardsMatch(players, names, roomId)

    // ---- finish → summary ----------------------------------------------------------------
    if (status !== 'finished') {
      await host.page.getByRole('button', { name: /^Encerrar( partida)?$/ }).first().click()
      await host.page.getByRole('dialog').getByRole('button', { name: 'Encerrar partida' }).click()
    }
    await expect(host.page.getByText('Partida encerrada')).toBeVisible()
    await expect(host.page.getByTestId('winner-row').first()).toContainText(winner!.player_name)
    for (const d of players) {
      await expect(d.page.getByRole('heading', { name: 'Partida encerrada' })).toBeVisible()
      await expect(d.page.getByText(winner!.player_name).first()).toBeVisible()
    }
    // 26/12: default theme is classico → neutral farewell; the Christmas one only in the natal theme
    await expect(tv.page.getByText('Fim de jogo! Obrigado por jogar!')).toBeVisible()
    await expect(tv.page.getByText('Feliz Natal')).toHaveCount(0)
    expect((await q<{ status: string }>('select status from public.rooms where id = $1', [roomId]))[0].status).toBe(
      'finished',
    )

    expect([host, tv, ...players].flatMap((d) => d.errors), 'uncaught page errors').toEqual([])
  } finally {
    for (const d of [host, tv, ...players]) await d?.context.close()
  }
})
