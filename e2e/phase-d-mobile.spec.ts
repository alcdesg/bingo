/**
 * Fase D (26/12) — Agente 05 (QA). Mobile layout of the config screens and the
 * TV footer (user complaint: texts misaligned / hard to read on mobile).
 *
 * For each screen (criar with an expanded stage, editar etapas e tema with an
 * expanded stage, chave, recuperar, convite, painel lobby, jogador lobby and
 * em jogo) at 320×640, 360×740, 390×844, 740×360 (and the @mobile project's
 * Pixel 7 in the tagged test):
 *  - no horizontal overflow (scrollWidth <= innerWidth);
 *  - no clipped text (overflow hidden/ellipsis/line-clamp cutting text; button
 *    text wider than its button);
 *  - labels next to switches/steppers not squeezed: label ≥ 40 % of the card
 *    width or stacked above the control, and ≥ 8 characters per line;
 *  - tap targets ≥ 44×44 (buttons, switches incl. their ::before hit area,
 *    stepper buttons, comboboxes).
 * Screenshots (320 and 360) go to the scratchpad for a visual check.
 * TV 1920×1080 (classico, natal, pascoa), running: footer controls, "Ativar som",
 * QR code and room code must not overlap each other.
 */
import { mkdirSync } from 'node:fs'
import { expect, test, type Browser, type Page } from '@playwright/test'
import {
  apiUser,
  closeDb,
  createRoomApi,
  drawApi,
  newDevice,
  roomCfg,
  rpc,
  stageCfg,
  url,
} from './helpers'

test.afterAll(async () => {
  await closeDb()
})

const SHOTS = process.env.QA_SHOTS ?? '/tmp/claude-0/s/338338211025/scratchpad/qa-d'
mkdirSync(SHOTS, { recursive: true })

interface Layout {
  overflowX: { scrollWidth: number; innerWidth: number }
  clipped: string[]
  squeezed: string[]
  smallTargets: string[]
  measured: { targets: number; labels: number; texts: number }
}

async function measure(page: Page): Promise<Layout> {
  return page.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect()
      if (r.width < 2 || r.height < 2) return false
      const cs = getComputedStyle(el)
      if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return false
      return !el.closest('.sr-only,[aria-hidden="true"],[data-sonner-toaster]')
    }
    const name = (el: Element) =>
      (el.getAttribute('aria-label') || el.textContent || el.getAttribute('data-testid') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 50)

    // 1. clipped text
    const clipped: string[] = []
    let texts = 0
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const seen = new Set<Element>()
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!(n.textContent ?? '').trim()) continue
      const el = n.parentElement
      if (!el || seen.has(el) || !visible(el)) continue
      seen.add(el)
      texts++
      // walk up to 3 ancestors that may clip this text
      for (let a: Element | null = el, i = 0; a && i < 4; a = a.parentElement, i++) {
        const cs = getComputedStyle(a)
        const hidden = /hidden|clip/.test(cs.overflowX) || cs.textOverflow === 'ellipsis'
        const vHidden = /hidden|clip/.test(cs.overflowY) || (cs as unknown as Record<string, string>).webkitLineClamp !== 'none'
        if (hidden && a.scrollWidth > a.clientWidth + 1) {
          clipped.push(`h-clip "${name(el)}" in <${a.tagName.toLowerCase()} class="${(a.getAttribute('class') ?? '').slice(0, 60)}"> ${a.scrollWidth}>${a.clientWidth}`)
          break
        }
        if (vHidden && /hidden|clip/.test(cs.overflowY) && a.scrollHeight > a.clientHeight + 2 && a.clientHeight > 0 && a.clientHeight < 400) {
          clipped.push(`v-clip "${name(el)}" ${a.scrollHeight}>${a.clientHeight}`)
          break
        }
      }
    }
    // button/link-button text wider than the button (white-space: nowrap spills out)
    // (the switch thumb translates inside its track: not text, skipped)
    const inHScroller = (el: Element) => {
      for (let a = el.parentElement; a; a = a.parentElement) if (/auto|scroll/.test(getComputedStyle(a).overflowX)) return true
      return false
    }
    for (const b of document.querySelectorAll('button:not([role="switch"]), a[data-slot="button"], [role="combobox"]')) {
      if (!visible(b)) continue
      if (b.scrollWidth > b.clientWidth + 1) clipped.push(`spill "${name(b)}" ${b.scrollWidth}>${b.clientWidth}`)
      const r = b.getBoundingClientRect()
      // cards in the swipe carousel (several cards) are off-screen on purpose
      if ((r.right > window.innerWidth + 0.5 || r.left < -0.5) && !inHScroller(b))
        clipped.push(`off-screen "${name(b)}" ${Math.round(r.left)}..${Math.round(r.right)}`)
    }

    // 2. labels next to switches / steppers
    const squeezed: string[] = []
    let labels = 0
    const controls = [...document.querySelectorAll('[data-slot="switch"], [role="group"][aria-label] > button:first-child')]
    for (const ctl of controls) {
      if (!visible(ctl)) continue
      const isSwitch = ctl.getAttribute('data-slot') === 'switch'
      const control = isSwitch ? ctl : ctl.parentElement!
      let label: Element | null = isSwitch && ctl.id ? document.querySelector(`label[for="${ctl.id}"]`) : null
      if (!label) label = control.parentElement?.querySelector(':scope > label') ?? null
      if (!label || !visible(label)) continue
      labels++
      const card = control.closest('[data-slot="card"]') ?? control.parentElement!.parentElement!
      const lr = label.getBoundingClientRect()
      const cr = control.getBoundingClientRect()
      const kr = card.getBoundingClientRect()
      const lh = parseFloat(getComputedStyle(label).lineHeight) || parseFloat(getComputedStyle(label).fontSize) * 1.3
      const lines = Math.max(1, Math.round(lr.height / lh))
      const text = (label.textContent ?? '').trim()
      const cpl = text.length / lines
      const stacked = lr.bottom <= cr.top + 2
      const wideEnough = lr.width >= 0.4 * kr.width
      // a short label that fits on one line is fine; a label that wraps must have room (≥ 40 %) or sit above the control
      if ((lines > 1 && !(stacked || wideEnough)) || (text.length >= 8 && cpl < 8)) {
        squeezed.push(`"${text}" label ${Math.round(lr.width)}px of card ${Math.round(kr.width)}px, ${lines} line(s), ${cpl.toFixed(1)} chars/line`)
      }
      // help text under the toggle
      const help = isSwitch ? document.getElementById(`${ctl.id}-help`) : null
      if (help && visible(help)) {
        const hr = help.getBoundingClientRect()
        const hlh = parseFloat(getComputedStyle(help).lineHeight) || 20
        const hl = Math.max(1, Math.round(hr.height / hlh))
        const hcpl = (help.textContent ?? '').trim().length / hl
        if (hcpl < 15 || hr.width < 0.6 * kr.width) squeezed.push(`help of "${text}": ${Math.round(hr.width)}px, ${hcpl.toFixed(1)} chars/line`)
      }
    }

    // 3. tap targets
    const smallTargets: string[] = []
    let targets = 0
    for (const t of document.querySelectorAll('button, [role="switch"], [role="combobox"], a[data-slot="button"], input[type="radio"]')) {
      if (!visible(t)) continue
      if (t.closest('[data-testid="theme-preview"]')) continue
      targets++
      const r = t.getBoundingClientRect()
      let w = r.width
      let h = r.height
      const before = getComputedStyle(t, '::before')
      if (before.content !== 'none' && before.position === 'absolute') {
        w += -Math.min(0, parseFloat(before.left) || 0) - Math.min(0, parseFloat(before.right) || 0)
        h += -Math.min(0, parseFloat(before.top) || 0) - Math.min(0, parseFloat(before.bottom) || 0)
      }
      if (w < 43.5 || h < 43.5) smallTargets.push(`"${name(t)}" ${Math.round(w)}×${Math.round(h)}`)
    }
    return {
      overflowX: { scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth },
      clipped: [...new Set(clipped)],
      squeezed: [...new Set(squeezed)],
      smallTargets: [...new Set(smallTargets)],
      measured: { targets, labels, texts },
    }
  })
}

interface Ctx {
  invite: string
  code: string
  hostKey: string
  runningInvite: string
}

async function setupRooms(): Promise<Ctx> {
  const api = await apiUser()
  const cfg = {
    ...roomCfg({ cards_per_player: 2, allow_late_join: true, auto_pause_on_win: false, manual_marking: true }),
    theme: 'festa_junina',
    stages: [
      stageCfg({ pattern_key: 'line_h', prize: 'Uma cesta de café da manhã bem completa', winners_quota: 3, allow_repeat_winner: false }),
      stageCfg({ pattern_key: 'four_corners', prize: 'Prêmio surpresa', winners_quota: 1 }),
      stageCfg({ pattern_key: 'full', prize: 'Prêmio principal', winners_quota: 1 }),
    ],
  }
  const lobby = await createRoomApi(api, 'Bingo do Arraiá da Família Albuquerque', cfg)
  for (const n of ['Vó Maria', 'Tio Zé']) await rpc(await apiUser(), 'join_room', { p_code: lobby.code, p_name: n })
  const running = await createRoomApi(api, 'Bingo do Arraiá — em jogo', cfg)
  await rpc(await apiUser(), 'join_room', { p_code: running.code, p_name: 'Dona Cida' })
  await rpc(api, 'start_game', { p_room_id: running.room_id })
  for (let i = 0; i < 10; i++) await drawApi(api, running.room_id)
  return { invite: url(`/sala/${lobby.code}`), code: lobby.code, hostKey: lobby.host_key, runningInvite: url(`/sala/${running.code}`) }
}

type Screen = { name: string; open: (page: Page) => Promise<void> }

function screens(ctx: Ctx): Screen[] {
  const expandFirstStage = async (page: Page) => {
    const t = page.getByTestId('stage-1').locator('button[aria-expanded]')
    if ((await t.getAttribute('aria-expanded')) !== 'true') await t.click()
    await expect(page.getByTestId('stage-1').getByLabel('Prêmio')).toBeVisible()
  }
  const asHost = async (page: Page) => {
    await page.goto(url('/'))
    await page.evaluate(([c, k]) => localStorage.setItem(`bingo:host-key:${c}`, k), [ctx.code, ctx.hostKey])
  }
  return [
    {
      name: 'criar',
      open: async (page) => {
        await page.goto(url('/criar'))
        await expandFirstStage(page)
      },
    },
    {
      name: 'editar',
      open: async (page) => {
        await asHost(page)
        await page.goto(url(`/sala/${ctx.code}/organizar?etapas`))
        await expect(page.getByRole('heading', { name: 'Editar etapas e tema' })).toBeVisible({ timeout: 20_000 })
        await expandFirstStage(page)
      },
    },
    {
      name: 'chave',
      open: async (page) => {
        await asHost(page)
        await page.goto(url(`/sala/${ctx.code}/chave`))
        await expect(page.getByTestId('host-key')).toBeVisible()
      },
    },
    {
      name: 'recuperar',
      open: async (page) => {
        await page.goto(url('/recuperar'))
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      },
    },
    {
      name: 'convite',
      open: async (page) => {
        await page.goto(ctx.invite)
        await expect(page.getByRole('button', { name: 'Entrar no bingo' })).toBeVisible()
      },
    },
    {
      name: 'painel-lobby',
      open: async (page) => {
        await asHost(page)
        await page.goto(url(`/sala/${ctx.code}/organizar`))
        await expect(page.getByRole('button', { name: 'Começar partida' })).toBeVisible({ timeout: 20_000 })
      },
    },
    {
      name: 'jogador-lobby',
      open: async (page) => {
        await page.goto(ctx.invite)
        await page.getByLabel('Seu nome').fill('Maria Eduarda')
        await page.getByRole('button', { name: 'Entrar no bingo' }).click()
        await expect(page.getByTestId('lobby-title')).toBeVisible({ timeout: 20_000 })
      },
    },
    {
      name: 'jogador-em-jogo',
      open: async (page) => {
        await page.goto(ctx.runningInvite)
        await page.getByLabel('Seu nome').fill('Maria Eduarda')
        await page.getByRole('button', { name: 'Entrar no bingo' }).click()
        await expect(page.getByTestId('draw-count')).toHaveText('Bola 10 de 75', { timeout: 20_000 })
      },
    },
  ]
}

const VIEWPORTS = [
  { w: 320, h: 640 },
  { w: 360, h: 740 },
  { w: 390, h: 844 },
  { w: 740, h: 360 },
]

async function runScreens(browser: Browser, ctx: Ctx, vp: { w: number; h: number } | null, page0?: Page) {
  const out: Record<string, Layout> = {}
  for (const s of screens(ctx)) {
    const context = page0
      ? null
      : await browser.newContext({
          viewport: { width: vp!.w, height: vp!.h },
          deviceScaleFactor: 2,
          isMobile: true,
          hasTouch: true,
          locale: 'pt-BR',
          timezoneId: 'America/Sao_Paulo',
        })
    const page = page0 ?? (await context!.newPage())
    try {
      if (page0) {
        // leave the previous room screen first (see BUG: same-tab invite of another room keeps the old room)
        await page.goto(url('/'))
        await expect(page.getByRole('link', { name: 'Criar uma sala' })).toBeVisible()
      }
      await s.open(page)
      await page.waitForTimeout(400)
      out[s.name] = await measure(page)
      const tag = vp ? `${vp.w}x${vp.h}` : 'project'
      if (vp && (vp.w === 320 || vp.w === 360 || vp.w === 740)) {
        // what the user sees: viewport screenshots while scrolling (sticky header/footer stay in place)
        const total = await page.evaluate(() => document.documentElement.scrollHeight)
        for (let k = 0, y = 0; y < total && k < 8; k++, y += vp.h - 120) {
          await page.evaluate((top) => window.scrollTo(0, top), y)
          await page.waitForTimeout(150)
          await page.screenshot({ path: `${SHOTS}/${s.name}-${tag}-${k}.png` })
        }
      }
    } finally {
      if (context) await context.close()
    }
  }
  return out
}

function problems(tag: string, res: Record<string, Layout>) {
  const p = { overflow: [] as string[], clipped: [] as string[], squeezed: [] as string[], small: [] as string[] }
  for (const [screen, m] of Object.entries(res)) {
    if (m.overflowX.scrollWidth > m.overflowX.innerWidth) p.overflow.push(`${tag} ${screen}: ${m.overflowX.scrollWidth} > ${m.overflowX.innerWidth}`)
    for (const c of m.clipped) p.clipped.push(`${tag} ${screen}: ${c}`)
    for (const c of m.squeezed) p.squeezed.push(`${tag} ${screen}: ${c}`)
    for (const c of m.smallTargets) p.small.push(`${tag} ${screen}: ${c}`)
  }
  return p
}

/**
 * Truncations that are on purpose or reported separately:
 *  - the invite URL in the share panel (truncate + copy button) — by design;
 *  - the room name in the room header (line-clamp-2) — observation O-D1;
 *  - the current stage name/prize in the player's in-game header (truncate) — D-BUG-2 (test "BUG: …" below).
 */
const KNOWN_CLIP = /#\/sala\/[A-Z0-9]{6}"|v-clip "Bingo do Arraiá da Família Albuquerque|jogador-em-jogo: h-clip .* in <p class="font-(display|bold) [^"]*truncate/

test('D1 config screens at 320/360/390/740×360: no horizontal overflow, no clipped text, labels not squeezed', async ({ browser }) => {
  test.setTimeout(300_000)
  const ctx = await setupRooms()
  const all = { overflow: [] as string[], clipped: [] as string[], squeezed: [] as string[], small: [] as string[] }
  const counts: Record<string, unknown> = {}
  for (const vp of VIEWPORTS) {
    const res = await runScreens(browser, ctx, vp)
    const p = problems(`${vp.w}x${vp.h}`, res)
    for (const k of Object.keys(all) as (keyof typeof all)[]) all[k].push(...p[k])
    counts[`${vp.w}x${vp.h}`] = Object.fromEntries(Object.entries(res).map(([s, m]) => [s, { sw: m.overflowX.scrollWidth, ...m.measured }]))
  }
  console.info(`[metrics] layout measured: ${JSON.stringify(counts)}`)
  console.info(`[metrics] tap targets < 44×44 (D2): ${JSON.stringify(all.small)}`)
  console.info(`[metrics] clipped (all, incl. known): ${JSON.stringify(all.clipped)}`)
  expect(all.overflow, 'horizontal overflow').toEqual([])
  expect(all.clipped.filter((c) => !KNOWN_CLIP.test(c)), 'clipped text').toEqual([])
  console.info(`[metrics] squeezed (all, incl. known): ${JSON.stringify(all.squeezed)}`)
  // O-D2: at 320 px "Cartelas por jogador" wraps to 2 lines (10 chars/line) at ~34 % of the card, next to the stepper
  expect(all.squeezed.filter((c) => !/^320x640 (criar|editar): "Cartelas por jogador"/.test(c)), 'squeezed labels').toEqual([])
})

test('regression (D-BUG-3): tap targets ≥ 44×44 on the config screens at 360×740 (buttons, switches, steppers, selects)', async ({ browser }) => {
  test.setTimeout(180_000)
  const ctx = await setupRooms()
  const res = await runScreens(browser, ctx, { w: 360, h: 741 })
  const p = problems('360x741', res)
  expect(p.small, 'tap targets smaller than 44×44').toEqual([])
})

test('D3 config screens on the project device @mobile: no overflow, no clipped text, labels not squeezed', async ({ browser, page }) => {
  test.setTimeout(240_000)
  const ctx = await setupRooms()
  const res = await runScreens(browser, ctx, null, page)
  const vp = page.viewportSize()!
  const p = problems(`${vp.width}x${vp.height}`, res)
  console.info(`[metrics] project ${vp.width}x${vp.height}: small targets ${JSON.stringify(p.small)}`)
  console.info(`[metrics] project ${vp.width}x${vp.height}: clipped ${JSON.stringify(p.clipped)} squeezed ${JSON.stringify(p.squeezed)}`)
  expect(p.overflow).toEqual([])
  expect(p.clipped.filter((c) => !KNOWN_CLIP.test(c))).toEqual([])
  expect(p.squeezed).toEqual([])
})

test('D4 TV 1920×1080 running (classico, natal, pascoa): footer controls, "Ativar som", QR code and room code do not overlap', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  const report: Record<string, unknown> = {}
  const overlaps: string[] = []
  for (const theme of ['classico', 'natal', 'pascoa']) {
    const api = await apiUser()
    const room = await createRoomApi(api, `Bingo TV ${theme} — nome comprido de sala`, {
      ...roomCfg({ auto_pause_on_win: false }),
      theme,
    })
    await rpc(await apiUser(), 'join_room', { p_code: room.code, p_name: 'Ana' })
    await rpc(api, 'start_game', { p_room_id: room.room_id })
    for (let i = 0; i < 8; i++) await drawApi(api, room.room_id)
    const tv = await newDevice(browser, `tv-${theme}`, 'desktop')
    await tv.page.setViewportSize({ width: 1920, height: 1080 })
    try {
      await tv.page.goto(url(`/sala/${room.code}/tv?k=${room.viewer_key}`))
      await expect(tv.page.getByTestId('tv-draw-count')).toHaveText('Bola 8 de 75')
      await expect(tv.page.getByTestId('tv-enable-sound')).toBeVisible()
      await tv.page.mouse.move(400, 400)
      await tv.page.mouse.move(420, 420)
      await tv.page.waitForTimeout(500)
      const boxes = await tv.page.evaluate(() => {
        const r = (el: Element | null | undefined) => {
          if (!el) return null
          const b = el.getBoundingClientRect()
          return { x: b.x, y: b.y, w: b.width, h: b.height }
        }
        const byText = (sel: string, re: RegExp) => [...document.querySelectorAll(sel)].find((e) => re.test(e.textContent ?? ''))
        const footer = document.querySelector('footer')!
        return {
          sairDaTv: r(byText('footer a', /Sair da TV/)),
          telaCheia: r(byText('footer button', /Tela cheia/)),
          som: r(footer.querySelector('button[aria-label*="som" i]')),
          ativarSom: r(document.querySelector('[data-testid="tv-enable-sound"]')),
          qr: r(document.querySelector('header [data-slot="qr-code"]')),
          codigo: r(byText('header p', /^Entre:/)),
          jogadores: r(document.querySelector('[data-testid="tv-players"]')),
          numberBoard: r(document.querySelector('[data-slot="number-board"]')),
          drawCount: r(document.querySelector('[data-testid="tv-draw-count"]')),
          footer: r(footer),
          docScroll: { w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight },
        }
      })
      await tv.page.screenshot({ path: `${SHOTS}/tv-${theme}-1920x1080.png` })
      report[theme] = boxes
      const named = Object.entries(boxes).filter(([k, v]) => v && 'x' in (v as object) && !['footer', 'numberBoard'].includes(k)) as [
        string,
        { x: number; y: number; w: number; h: number },
      ][]
      for (const [k, v] of named) expect(v.w * v.h, `${theme}: ${k} has a size`).toBeGreaterThan(0)
      const inter = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
        a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
      for (let i = 0; i < named.length; i++)
        for (let j = i + 1; j < named.length; j++)
          if (inter(named[i][1], named[j][1])) overlaps.push(`${theme}: ${named[i][0]} ∩ ${named[j][0]}`)
      // "Ativar som" also must not cover the number board
      if (boxes.ativarSom && boxes.numberBoard && inter(boxes.ativarSom, boxes.numberBoard)) overlaps.push(`${theme}: ativarSom ∩ numberBoard`)
      expect(boxes.docScroll).toEqual({ w: 1920, h: 1080 })
      for (const k of ['sairDaTv', 'telaCheia', 'som', 'ativarSom', 'qr', 'codigo'] as const) {
        expect(boxes[k], `${theme}: ${k} found`).not.toBeNull()
      }
    } finally {
      await tv.context.close()
    }
  }
  console.info(`[metrics] TV boxes: ${JSON.stringify(report)}`)
  expect(overlaps).toEqual([])
})

test('regression (D-BUG-2): player in-game header does not cut the current stage name and prize at 320–390 px ("Uma linha horiz…")', async ({ browser }) => {
  // Minimal repro: running room, stage 1 = "Uma linha horizontal", prize "Uma cesta de café da manhã bem completa",
  // player at 360×740 → the sticky header shows the stage name and the prize with text-overflow: ellipsis.
  const api = await apiUser()
  const room = await createRoomApi(api, 'Corte etapa', {
    ...roomCfg({ allow_late_join: true, auto_pause_on_win: false }),
    stages: [stageCfg({ pattern_key: 'line_h', prize: 'Uma cesta de café da manhã bem completa', winners_quota: 3 })],
  })
  await rpc(api, 'start_game', { p_room_id: room.room_id })
  await drawApi(api, room.room_id)
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, locale: 'pt-BR' })
  try {
    const page = await context.newPage()
    await page.goto(url(`/sala/${room.code}`))
    await page.getByLabel('Seu nome').fill('Juju')
    await page.getByRole('button', { name: 'Entrar no bingo' }).click()
    await expect(page.getByTestId('draw-count')).toHaveText('Bola 1 de 75', { timeout: 20_000 })
    const cut = await page.evaluate(() =>
      [...document.querySelectorAll('p.truncate')]
        .filter((p) => p.scrollWidth > p.clientWidth + 1)
        .map((p) => `${(p.textContent ?? '').trim()} (${p.scrollWidth}>${p.clientWidth})`),
    )
    expect(cut, 'text cut with an ellipsis in the in-game header').toEqual([])
  } finally {
    await context.close()
  }
})

test('regression (D-BUG-4): 320 px player header — the sound button stays on the first line (3-line header) with a suggested room name', async ({
  browser,
}) => {
  // docs/ux.md §12.3 says: "1ª linha: voltar · nome · som; 2ª linha: estado e conexão".
  const api = await apiUser()
  const rows: string[] = []
  const bad: string[] = []
  for (const name of ['Nosso bingo', 'Bingo de Natal', 'Bingo de Aniversário', 'Bingo do Arraiá']) {
    const room = await createRoomApi(api, name, roomCfg())
    for (const w of [320, 360]) {
      const context = await browser.newContext({ viewport: { width: w, height: 700 }, isMobile: true, hasTouch: true, locale: 'pt-BR' })
      try {
        const page = await context.newPage()
        await page.goto(url(`/sala/${room.code}`))
        await page.getByLabel('Seu nome').fill('Juju')
        await page.getByRole('button', { name: 'Entrar no bingo' }).click()
        await expect(page.getByTestId('lobby-title')).toBeVisible({ timeout: 20_000 })
        const r = await page.evaluate(() => {
          const back = document.querySelector('[data-testid="back-button"]')!.getBoundingClientRect()
          const snd = document.querySelector('header button[aria-label$="som"]')!.getBoundingClientRect()
          return { backTop: back.top, backBottom: back.bottom, sndTop: snd.top }
        })
        const ownLine = r.sndTop >= r.backBottom - 2
        rows.push(`${w}px "${name}": sound ${ownLine ? 'ON ITS OWN LINE' : 'same line'} (back ${Math.round(r.backTop)}–${Math.round(r.backBottom)}, sound top ${Math.round(r.sndTop)})`)
        if (ownLine) bad.push(`${w}px "${name}"`)
      } finally {
        await context.close()
      }
    }
  }
  console.info(`[metrics] player header rows:\n${rows.join('\n')}`)
  expect(bad, 'sound button on a line of its own').toEqual([])
})
