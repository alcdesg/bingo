/**
 * Fase D (26/12) — Agente 05 (QA). Room themes in the browser.
 *
 * B1 Criar sala: picking each theme updates the preview (data-preview-theme) and
 *    the suggested name, while the page itself stays classico; the room is
 *    stored with the chosen theme.
 * B2 Live: natal room → join screen (before joining), player, host and TV show
 *    natal; host changes to verao in "Editar etapas e tema" → every device
 *    switches without reload; outside a room (home, criar, recuperar, 404) the
 *    page is classico; the theme never reaches localStorage/sessionStorage.
 * B3 Per theme (all 8): join screen theme before joining, lobby welcome text,
 *    TV finish text (expected texts written here from docs/ux.md §11.3, not
 *    imported from src), and WCAG contrast measured in the browser for key
 *    pairs + every visible text element of the player and host screens.
 */
import { expect, test, type Page } from '@playwright/test'
import {
  apiUser,
  closeDb,
  createRoomApi,
  drawApi,
  joinUI,
  newDevice,
  q,
  roomCfg,
  rpc,
  storageSnapshot,
  submitCreateUI,
  url,
  type Device,
} from './helpers'

test.afterAll(async () => {
  await closeDb()
})

type Key = 'classico' | 'natal' | 'ano_novo' | 'pascoa' | 'festa_junina' | 'verao' | 'inverno' | 'aniversario'
const EXPECT: Record<Key, { label: string; name: string; welcome: (n: string) => string; finish: string }> = {
  classico: { label: 'Clássico', name: 'Nosso bingo', welcome: (n) => `Você está dentro, ${n}!`, finish: 'Fim de jogo! Obrigado por jogar!' },
  natal: { label: 'Natal', name: 'Bingo de Natal', welcome: (n) => `🎄 Você está dentro, ${n}!`, finish: 'Fim de jogo! Feliz Natal!' },
  ano_novo: { label: 'Ano Novo', name: 'Bingo de Ano Novo', welcome: (n) => `🥂 Você está dentro, ${n}!`, finish: 'Fim de jogo! Feliz Ano Novo!' },
  pascoa: { label: 'Páscoa', name: 'Bingo de Páscoa', welcome: (n) => `🐣 Você está dentro, ${n}!`, finish: 'Fim de jogo! Feliz Páscoa!' },
  festa_junina: { label: 'Festa Junina', name: 'Bingo do Arraiá', welcome: (n) => `🌽 Você está no arraiá, ${n}!`, finish: 'Fim de jogo! Viva São João!' },
  verao: { label: 'Verão', name: 'Bingo de Verão', welcome: (n) => `☀️ Você está dentro, ${n}!`, finish: 'Fim de jogo! Bom verão!' },
  inverno: { label: 'Inverno', name: 'Bingo de Inverno', welcome: (n) => `❄️ Você está dentro, ${n}!`, finish: 'Fim de jogo! Fique quentinho!' },
  aniversario: { label: 'Aniversário', name: 'Bingo de Aniversário', welcome: (n) => `🎂 Você está dentro, ${n}!`, finish: 'Fim de jogo! Parabéns pra você!' },
}
const KEYS = Object.keys(EXPECT) as Key[]
const THEME_WORDS = new RegExp(`theme|${KEYS.join('|')}`, 'i')

const htmlTheme = (p: Page) => p.evaluate(() => document.documentElement.getAttribute('data-theme'))

/** Sets a marker on window; if the page reloads/navigates (full document) the marker disappears. */
const plantMarker = (p: Page) => p.evaluate(() => ((window as unknown as { __qa: number }).__qa = 42))
const markerAlive = (p: Page) => p.evaluate(() => (window as unknown as { __qa?: number }).__qa === 42)

async function expectNoThemeInStorage(d: Device) {
  const s = await storageSnapshot(d.page)
  for (const [k, v] of [...Object.entries(s.ls), ...Object.entries(s.ss)]) {
    expect(`${k}=${k.startsWith('sb-') ? '<auth>' : v}`, `${d.label}: storage entry mentions a theme`).not.toMatch(THEME_WORDS)
    expect(k.startsWith('sb-') || k.startsWith('bingo:host-key:') || k.startsWith('bingo:viewer-key:'), `${d.label}: unexpected key ${k}`).toBe(true)
  }
  expect(Object.keys(s.ss)).toEqual([])
  expect(s.idb).toEqual([])
  expect(s.cacheKeys).toEqual([])
  expect(s.sw).toBe(0)
}

// ---------------------------------------------------------------------------
// Contrast probe (runs in the page). Colors are normalized with a 1×1 canvas
// (any CSS color syntax → sRGB), backgrounds are composited from <html> down
// to the element (alpha layers such as bg-background/95), ancestor opacity is
// applied to the text color. Disabled controls are exempt (WCAG 1.4.3).
// ---------------------------------------------------------------------------
interface Pair { what: string; ratio: number; large: boolean; text: string; fg: string; bg: string }
interface Probe { body: Pair; primary: Pair[]; muted: Pair[]; letters: Pair[]; stamps: Pair[]; all: Pair[] }

async function probeContrast(page: Page): Promise<Probe> {
  // Measure the settled screen: wait for finite CSS animations/transitions (fade-ins, stamps)
  // to end, otherwise a half-faded element reads as low contrast (seen in CI, aniversario host).
  await page.waitForFunction(
    () => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
    undefined,
    { timeout: 10_000 },
  )
  return page.evaluate(() => {
    const cv = document.createElement('canvas')
    cv.width = cv.height = 1
    const ctx = cv.getContext('2d', { willReadFrequently: true })!
    const rgba = (c: string): [number, number, number, number] => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = '#000'
      ctx.fillStyle = c
      ctx.fillRect(0, 0, 1, 1)
      const d = ctx.getImageData(0, 0, 1, 1).data
      return [d[0], d[1], d[2], d[3] / 255]
    }
    const over = (top: number[], under: number[]) => {
      const a = top[3]
      return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1)
    }
    const lum = (c: number[]) => {
      const f = (v: number) => {
        const s = v / 255
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])
    }
    const ratio = (a: number[], b: number[]) => {
      const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
      return (x + 0.05) / (y + 0.05)
    }
    const hex = (c: number[]) => '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
    const chain = (el: Element) => {
      const out: Element[] = []
      for (let e: Element | null = el; e; e = e.parentElement) out.unshift(e)
      return out
    }
    // Opacity groups: an element with opacity o renders its subtree over the base, then blends with the base by o.
    const render = (els: Element[], i: number, base: number[], text: number[] | null, extraBg?: number[]): number[] => {
      const e = els[i]
      const cs = getComputedStyle(e)
      const o = Number(cs.opacity || 1)
      const c = rgba(cs.backgroundColor)
      let inner = c[3] > 0 ? over(c, base) : base
      let content: number[]
      if (i === els.length - 1) {
        if (extraBg) inner = over(extraBg, inner)
        content = text ? over(text, inner) : inner
      } else content = render(els, i + 1, inner, text, extraBg)
      return [0, 1, 2].map((k) => o * content[k] + (1 - o) * base[k]).concat(1)
    }
    const bgOf = (el: Element, extraBg?: number[]) => render(chain(el), 0, [255, 255, 255, 1], null, extraBg)
    const fgOf = (el: Element, fg: number[], extraBg?: number[]) => render(chain(el), 0, [255, 255, 255, 1], fg, extraBg)
    const isLarge = (el: Element) => {
      const cs = getComputedStyle(el)
      const px = parseFloat(cs.fontSize)
      return px >= 24 || (px >= 18.66 && Number(cs.fontWeight) >= 700)
    }
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect()
      if (r.width <= 1 || r.height <= 1) return false
      const cs = getComputedStyle(el)
      return cs.visibility !== 'hidden' && cs.display !== 'none'
    }
    const disabled = (el: Element) => Boolean(el.closest('[disabled],[aria-disabled="true"],fieldset:disabled,[data-disabled]'))
    /** extraBg: a disc drawn under the text that is not an ancestor (the stamp), composited under the text element. */
    const pair = (what: string, el: Element, extraBg?: number[]): Pair => {
      const textColor = rgba(getComputedStyle(el).color)
      const bg = bgOf(el, extraBg)
      const fg = fgOf(el, textColor, extraBg)
      return {
        what,
        ratio: Math.round(ratio(fg, bg) * 100) / 100,
        large: isLarge(el),
        text: (el.textContent ?? '').trim().slice(0, 40),
        fg: hex(fg),
        bg: hex(bg),
      }
    }
    const expect0 = (ok: boolean) => {
      if (!ok) throw new Error('stamp without number')
    }
    const body = pair('body', document.body)
    const primary = [...document.querySelectorAll('.bg-primary')]
      .filter((e) => visible(e) && (e.textContent ?? '').trim() && !disabled(e))
      .map((e) => pair('primary', e))
    const muted = [...document.querySelectorAll('.text-muted-foreground')]
      .filter((e) => visible(e) && (e.textContent ?? '').trim() && !disabled(e))
      .map((e) => pair('muted', e))
    const letters = [...document.querySelectorAll('[data-slot="bingo-card"] [role="columnheader"]')]
      .filter(visible)
      .map((e) => pair(`letter ${e.textContent}`, e))
    // stamp = absolutely positioned sibling disc; the number is drawn on top of it
    const stamps = [...document.querySelectorAll('[data-slot="bingo-card"] [data-slot="stamp"]')].filter(visible).map((st) => {
      const cell = st.parentElement!
      const num = [...cell.querySelectorAll('span.relative')].find((s) => /\d/.test(s.textContent ?? ''))!
      // the stamp disc sits between the cell and the number (and the stamp has no opacity of its own when settled)
      expect0(cell.contains(num))
      return pair(`stamp ${num.textContent}`, num, rgba(getComputedStyle(st).backgroundColor))
    })
    // every visible element with its own text, except stamped numbers (measured above)
    const all: Pair[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const seen = new Set<Element>()
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!(n.textContent ?? '').trim()) continue
      const el = n.parentElement
      if (!el || seen.has(el)) continue
      seen.add(el)
      if (!visible(el) || disabled(el) || el.closest('.sr-only,script,style,[data-sonner-toaster]')) continue
      if (el.parentElement?.querySelector(':scope > [data-slot="stamp"]')) continue
      if (el.closest('[data-slot="bingo-card"] [role="columnheader"]')) continue
      all.push(pair(el.closest('[data-slot="recent-draws"]') ? 'recent-draw' : 'text', el))
    }
    return { body, primary, muted, letters, stamps, all }
  })
}

const minOf = (ps: Pair[]) => ps.reduce<Pair | null>((m, p) => (!m || p.ratio < m.ratio ? p : m), null)
const failing = (ps: Pair[]) => ps.filter((p) => p.ratio < (p.large ? 3 : 4.5))

// ---------------------------------------------------------------------------

test('B1 Criar sala: each theme updates the preview and suggested name; page stays classico; room stored with the theme', async ({
  browser,
}) => {
  const host = await newDevice(browser, 'host', 'desktop')
  try {
    const page = host.page
    await page.goto(url('/criar'))
    await expect(page.getByTestId('theme-picker')).toBeVisible()
    expect(await htmlTheme(page)).toBe('classico')
    await expect(page.getByTestId('theme-preview')).toHaveAttribute('data-preview-theme', 'classico')
    await expect(page.getByLabel('Nome da sala')).toHaveValue('Nosso bingo')
    await expect(page.locator('[data-theme-option]')).toHaveCount(8)
    for (const k of KEYS) {
      const radio = page.getByRole('radio', { name: EXPECT[k].label, exact: true })
      await radio.check()
      await expect(radio).toBeChecked()
      await expect(page.locator(`[data-theme-option="${k}"] input`)).toBeChecked()
      await expect(page.getByTestId('theme-preview')).toHaveAttribute('data-preview-theme', k)
      await expect(page.getByTestId('theme-preview')).toContainText(`tema ${EXPECT[k].label}`)
      // the preview is painted with the theme (its inner surface has data-theme=k)
      await expect(page.locator(`[data-testid="theme-preview"] [data-theme="${k}"]`)).toHaveCount(1)
      await expect(page.getByLabel('Nome da sala')).toHaveValue(EXPECT[k].name)
      expect(await htmlTheme(page), `outside a room the page stays classico (picked ${k})`).toBe('classico')
    }
    // keyboard: arrows move between the native radios
    await page.getByRole('radio', { name: 'Clássico', exact: true }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('radio', { name: 'Natal', exact: true })).toBeChecked()
    // own name is kept when the theme changes
    await page.getByLabel('Nome da sala').fill('Família Souza')
    await page.getByRole('radio', { name: 'Páscoa', exact: true }).check()
    await expect(page.getByLabel('Nome da sala')).toHaveValue('Família Souza')
    const room = await submitCreateUI(page)
    const [row] = await q<{ theme: string; name: string }>('select theme, name from public.rooms where code = $1', [room.code])
    expect(row).toEqual({ theme: 'pascoa', name: 'Família Souza' })
    await expect.poll(() => htmlTheme(page)).toBe('pascoa') // host panel shows the room theme
    await expectNoThemeInStorage(host)
  } finally {
    await host.context.close()
  }
})

test('B2 live theme: natal on join screen/player/host/TV; host switches to verao in the lobby → all devices switch without reload; outside rooms classico; no storage', async ({
  browser,
}) => {
  test.setTimeout(180_000)
  const host = await newDevice(browser, 'host', 'desktop')
  const player = await newDevice(browser, 'Lia', 'mobile')
  const tv = await newDevice(browser, 'tv', 'desktop')
  try {
    // ---- create with natal ----------------------------------------------------------------
    await host.page.goto(url('/criar'))
    await host.page.getByRole('radio', { name: 'Natal', exact: true }).check()
    await expect(host.page.getByLabel('Nome da sala')).toHaveValue('Bingo de Natal')
    const room = await submitCreateUI(host.page)
    expect((await q<{ theme: string }>('select theme from public.rooms where code = $1', [room.code]))[0].theme).toBe('natal')
    await expect.poll(() => htmlTheme(host.page)).toBe('natal')

    // ---- join screen shows the theme before joining ---------------------------------------
    await player.page.goto(room.invite)
    await expect(player.page.getByRole('button', { name: 'Entrar no bingo' })).toBeVisible()
    await expect.poll(() => htmlTheme(player.page)).toBe('natal')
    await player.page.getByLabel('Seu nome').fill('Lia')
    await player.page.getByRole('button', { name: 'Entrar no bingo' }).click()
    await expect(player.page.getByTestId('lobby-title')).toHaveText('🎄 Você está dentro, Lia!')
    expect(await htmlTheme(player.page)).toBe('natal')

    await tv.page.goto(room.tvLink)
    await expect(tv.page.getByTestId('tv-code')).toHaveText(room.code)
    await expect.poll(() => htmlTheme(tv.page)).toBe('natal')

    // ---- host edits the theme -------------------------------------------------------------
    for (const d of [host, player, tv]) await plantMarker(d.page)
    await host.page.getByRole('button', { name: 'Editar etapas e tema' }).click()
    await expect(host.page.getByRole('heading', { name: 'Editar etapas e tema' })).toBeVisible()
    await expect(host.page).toHaveURL(/organizar\?etapas/)
    await host.page.getByRole('radio', { name: 'Verão', exact: true }).check()
    // the host screen previews the choice; nobody else changes before saving
    await expect.poll(() => htmlTheme(host.page)).toBe('verao')
    await host.page.waitForTimeout(1500)
    expect(await htmlTheme(player.page)).toBe('natal')
    expect(await htmlTheme(tv.page)).toBe('natal')
    expect((await q<{ theme: string }>('select theme from public.rooms where code = $1', [room.code]))[0].theme).toBe('natal')

    const t0 = Date.now()
    await host.page.getByRole('button', { name: 'Salvar' }).click()
    await expect(host.page.getByText('Alterações salvas!')).toBeVisible()
    await expect(host.page).not.toHaveURL(/\?etapas/)
    await expect.poll(() => htmlTheme(player.page), { timeout: 15_000 }).toBe('verao')
    const playerMs = Date.now() - t0
    await expect.poll(() => htmlTheme(tv.page), { timeout: 15_000 }).toBe('verao')
    const tvMs = Date.now() - t0
    expect(await htmlTheme(host.page)).toBe('verao')
    expect((await q<{ theme: string }>('select theme from public.rooms where code = $1', [room.code]))[0].theme).toBe('verao')
    for (const d of [host, player, tv]) expect(await markerAlive(d.page), `${d.label} reloaded`).toBe(true)
    // occasion texts follow live too (player lobby title, room header emoji)
    await expect(player.page.getByTestId('lobby-title')).toHaveText('☀️ Você está dentro, Lia!')
    console.info(`[metrics] theme switch after "Salvar": player ${playerMs} ms, TV ${tvMs} ms (no reload)`)

    // ---- outside rooms: classico ------------------------------------------------------------
    for (const path of ['/', '/criar', '/recuperar', '/nao-existe']) {
      await player.page.goto(url(path))
      await player.page.waitForLoadState('networkidle')
      expect(await htmlTheme(player.page), `${path} on the player's device`).toBe('classico')
    }
    // in-app navigation from a themed room back to home also resets to classico
    await host.page.getByTestId('back-button').click()
    await expect(host.page).toHaveURL(/#\/$/)
    await expect.poll(() => htmlTheme(host.page)).toBe('classico')

    for (const d of [host, player, tv]) await expectNoThemeInStorage(d)
  } finally {
    for (const d of [host, player, tv]) await d.context.close()
  }
})

test('B3 every theme: join screen before joining, welcome text, TV finish text; WCAG contrast on player/host screens', async ({
  browser,
}) => {
  test.setTimeout(300_000)
  const summary: Record<string, unknown> = {}
  const problems: string[] = []
  const recentProblems: string[] = []
  for (const k of KEYS) {
    const api = await apiUser()
    const room = await createRoomApi(api, `Contraste ${k}`, { ...roomCfg({ auto_pause_on_win: false }), theme: k })
    const player = await newDevice(browser, `p-${k}`, 'mobile')
    const host = await newDevice(browser, `h-${k}`, 'desktop')
    const tv = await newDevice(browser, `tv-${k}`, 'desktop')
    try {
      const invite = url(`/sala/${room.code}`)
      await player.page.goto(invite)
      await expect(player.page.getByRole('button', { name: 'Entrar no bingo' })).toBeVisible()
      await expect.poll(() => htmlTheme(player.page), { message: `${k}: join screen` }).toBe(k)
      const join = await probeContrast(player.page)
      await player.page.getByLabel('Seu nome').fill('Juju')
      await player.page.getByRole('button', { name: 'Entrar no bingo' }).click()
      await expect(player.page.getByTestId('lobby-title')).toHaveText(EXPECT[k].welcome('Juju'))
      const lobby = await probeContrast(player.page)

      await rpc(api, 'start_game', { p_room_id: room.room_id })
      // 12 balls, then more until the player's card has at least one drawn number (a stamp to
      // measure): with 12 balls a card has none ~1 % of the time.
      const cardNums = (await q<{ numbers: number[] }>('select numbers from public.cards where room_id = $1', [room.room_id]))[0].numbers
      let nDrawn = 0
      const drawnSet = new Set<number>()
      while (nDrawn < 12 || !cardNums.some((n) => n !== 0 && drawnSet.has(n))) {
        drawnSet.add((await drawApi(api, room.room_id)).number)
        nDrawn++
      }
      await expect(player.page.getByTestId('draw-count')).toHaveText(`Bola ${nDrawn} de 75`, { timeout: 15_000 })
      // let the stamp animation finish
      await player.page.waitForTimeout(800)
      const running = await probeContrast(player.page)

      // host panel on a browser: the stored organizer key is claimed automatically
      await host.page.goto(url('/'))
      await host.page.evaluate(([c, key]) => localStorage.setItem(`bingo:host-key:${c}`, key), [room.code, room.host_key])
      await host.page.goto(url(`/sala/${room.code}/organizar`))
      await expect(host.page.getByRole('button', { name: 'Sortear próximo número' })).toBeEnabled({ timeout: 20_000 })
      await expect.poll(() => htmlTheme(host.page)).toBe(k)
      const hostP = await probeContrast(host.page)

      await tv.page.goto(url(`/sala/${room.code}/tv?k=${room.viewer_key}`))
      await expect(tv.page.getByTestId('tv-draw-count')).toHaveText(`Bola ${nDrawn} de 75`)
      await expect.poll(() => htmlTheme(tv.page)).toBe(k)
      const tvP = await probeContrast(tv.page)

      await rpc(api, 'finish_game', { p_room_id: room.room_id })
      await expect(tv.page.getByText(EXPECT[k].finish, { exact: true })).toBeVisible({ timeout: 15_000 })
      for (const other of KEYS.filter((o) => EXPECT[o].finish !== EXPECT[k].finish)) {
        await expect(tv.page.getByText(EXPECT[other].finish)).toHaveCount(0)
      }

      const keyPairs = [
        running.body,
        ...hostP.primary,
        ...running.muted,
        ...hostP.muted,
        ...running.letters,
        ...running.stamps,
      ]
      const tag = (where: string, ps: Pair[]) => ps.map((p) => ({ ...p, what: `${where}/${p.what}` }))
      const everything = [
        ...tag('join', join.all),
        ...tag('lobby', lobby.all),
        ...tag('player', running.all),
        ...tag('host', hostP.all),
        ...tag('tv', tvP.all),
        ...tag('player', running.letters),
        ...tag('player', running.stamps),
        ...tag('host', hostP.primary),
      ]
      expect(running.letters.length, `${k}: B I N G O letters measured`).toBeGreaterThanOrEqual(5)
      expect(running.stamps.length, `${k}: stamps measured`).toBeGreaterThan(0)
      expect(hostP.primary.length, `${k}: primary buttons measured`).toBeGreaterThan(0)
      const row = {
        body: running.body.ratio,
        primaryMin: minOf(hostP.primary)?.ratio,
        mutedMin: minOf([...running.muted, ...hostP.muted])?.ratio,
        lettersMin: minOf(running.letters)?.ratio,
        stampsMin: minOf(running.stamps)?.ratio,
        keyMin: minOf(keyPairs),
        allMin: minOf(everything),
        measured: everything.length,
      }
      summary[k] = row
      for (const f of failing(everything)) {
        const line = `${k}: ${f.what} "${f.text}" ${f.fg} on ${f.bg} = ${f.ratio}${f.large ? ' (large)' : ''}`
        // known, reported separately as D-BUG (test "BUG: recent-draw balls …" below)
        if (f.what.endsWith('/recent-draw')) recentProblems.push(line)
        else problems.push(line)
      }
      const recent = everything.filter((p) => p.what.endsWith('/recent-draw'))
      ;(row as Record<string, unknown>).recentMin = minOf(recent)?.ratio
      ;(row as Record<string, unknown>).minExRecent = minOf(everything.filter((p) => !p.what.endsWith('/recent-draw')))
    } finally {
      for (const d of [player, host, tv]) await d.context.close()
    }
  }
  console.info(`[metrics] contrast per theme: ${JSON.stringify(summary)}`)
  console.info(`[metrics] recent-draw balls below 4.5 (D-BUG-1): ${JSON.stringify([...new Set(recentProblems)])}`)
  expect([...new Set(problems)], 'text below WCAG AA (4.5, or 3 for large text)').toEqual([])
})

test('regression (D-BUG-1): recent-draw balls stay ≥ 4.5:1 in the verao theme — white 18px digits on the N column', async ({ browser }) => {
  // Minimal repro: verao room, 1 player, 12 balls; "Últimos" shows older balls with opacity-90 →
  // the N column (#087f5b) blends with the page background and the white digits drop to ~4.2:1.
  const api = await apiUser()
  const room = await createRoomApi(api, 'Contraste recentes', { ...roomCfg({ auto_pause_on_win: false }), theme: 'verao' })
  const player = await newDevice(browser, 'p', 'mobile')
  try {
    await joinUI(player.page, url(`/sala/${room.code}`), 'Juju')
    await rpc(api, 'start_game', { p_room_id: room.room_id })
    // draw until an N ball (31..45) is among the older recent balls (not the newest)
    const drawn: number[] = []
    for (let i = 0; i < 75; i++) {
      drawn.push((await drawApi(api, room.room_id)).number)
      const older = drawn.slice(-5, -2) // RecentDraws on the player shows max 4 of drawn.slice(0, -1); idx 0 is not faded
      if (drawn.length >= 6 && older.some((n) => n >= 31 && n <= 45)) break
    }
    await expect(player.page.getByTestId('draw-count')).toHaveText(`Bola ${drawn.length} de 75`, { timeout: 15_000 })
    const p = await probeContrast(player.page)
    const recent = p.all.filter((x) => x.what === 'recent-draw')
    expect(recent.length).toBeGreaterThan(0)
    console.info(`[metrics] verao recent-draw min: ${JSON.stringify(minOf(recent))}`)
    expect(failing(recent), 'recent-draw text below 4.5:1').toEqual([])
  } finally {
    await player.context.close()
  }
})
