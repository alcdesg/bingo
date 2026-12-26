/**
 * Temas da sala (docs/ux.md §11). Fonte única de: paleta (variáveis CSS de
 * src/index.css), decoração (padrão de fundo + faixa) e textos da ocasião.
 *
 * O tema é DADO DA SALA, lido do banco (snapshot.room.theme / RoomLookup.theme);
 * nunca é guardado no navegador (docs/architecture.md §7.1 e §13).
 */
import type { ThemeKey } from '@/types/contracts'

/** Ordem de exibição no seletor. 'classico' = padrão neutro. */
export const THEME_KEYS = [
  'classico',
  'natal',
  'ano_novo',
  'pascoa',
  'festa_junina',
  'verao',
  'inverno',
  'aniversario',
] as const satisfies readonly ThemeKey[]

export const DEFAULT_THEME: ThemeKey = 'classico'

/** Cores de um tema (claras). Os nomes seguem os tokens de src/index.css. */
export interface ThemePalette {
  background: string
  foreground: string
  card: string
  muted: string
  mutedForeground: string
  primary: string
  festive: string
  gold: string
  goldForeground: string
  goldSoft: string
  secondary: string
  accent: string
  accentForeground: string
  border: string
  input: string
  ring: string
  /** Colunas B I N G O (texto branco por cima). */
  columns: readonly [string, string, string, string, string]
}

/** Cores de estado compartilhadas por todos os temas (consistência de significado). */
export const SHARED_COLORS = {
  onColor: '#ffffff',
  destructive: '#b42318',
  success: '#17734a',
  warning: '#a35400',
} as const

export interface ThemeTexts {
  /** Saudação da ocasião (ex.: "Feliz Natal!"); null = neutro. */
  farewell: string | null
  /** Linha de comemoração junto do ganhador (ex.: "Que presente!"). */
  cheer: string
  /** TV no lobby, sem ninguém ainda. */
  waiting: string
  /** Nome sugerido para a sala. */
  defaultRoomName: string
  /** Título do lobby do jogador. */
  welcome(name: string): string
}

export interface ThemeDecor {
  /** Emoji da ocasião ('' no neutro). Sempre decorativo (aria-hidden). */
  emoji: string
  /** CSS background-image do fundo (sutil) ou 'none'. */
  pattern: string
  /** CSS background da faixa decorativa do cabeçalho. */
  ribbon: string
  /** Altura da faixa em px. */
  ribbonHeight: number
}

export interface ThemeDef {
  key: ThemeKey
  label: string
  /** Uma linha para o seletor. */
  description: string
  palette: ThemePalette
  decor: ThemeDecor
  texts: ThemeTexts
}

// ---------- decoração (SVG em data URI, cores fixas por tema) ----------

function svgUrl(svg: string): string {
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}

function tile(size: number, body: string): string {
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${body}</svg>`)
}

function snowflake(x: number, y: number, r: number, color: string, opacity: number): string {
  const pt = (deg: number, d: number) => {
    const a = (deg * Math.PI) / 180
    return `${+(x + Math.cos(a) * d).toFixed(2)} ${+(y + Math.sin(a) * d).toFixed(2)}`
  }
  // 6 braços, cada um com um "v" perto da ponta.
  const d = [0, 60, 120, 180, 240, 300]
    .map((deg) => `M${x} ${y}L${pt(deg, r)}M${pt(deg + 28, r * 0.72)}L${pt(deg, r * 0.5)}L${pt(deg - 28, r * 0.72)}`)
    .join('')
  return `<path d="${d}" stroke="${color}" stroke-opacity="${opacity}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`
}

function sparkle(x: number, y: number, s: number, color: string, opacity: number): string {
  const k = s * 0.28
  return `<path d="M${x} ${y - s}L${x + k} ${y - k}L${x + s} ${y}L${x + k} ${y + k}L${x} ${y + s}L${x - k} ${y + k}L${x - s} ${y}L${x - k} ${y - k}Z" fill="${color}" fill-opacity="${opacity}"/>`
}

function dot(x: number, y: number, r: number, color: string, opacity: number): string {
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}" fill-opacity="${opacity}"/>`
}

function egg(x: number, y: number, color: string, opacity: number, rot: number): string {
  return `<ellipse cx="${x}" cy="${y}" rx="7" ry="9.5" fill="${color}" fill-opacity="${opacity}" transform="rotate(${rot} ${x} ${y})"/>`
}

function confetti(x: number, y: number, color: string, rot: number): string {
  return `<rect x="${x - 4}" y="${y - 1.75}" width="8" height="3.5" rx="1.2" fill="${color}" fill-opacity=".28" transform="rotate(${rot} ${x} ${y})"/>`
}

const BUNTING = svgUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="16" viewBox="0 0 120 16"><path d="M0 1.5H120" stroke="#6a5a48" stroke-width="1.2"/>${[
    '#c0263a',
    '#f2b632',
    '#1d5fa8',
    '#2e7d32',
    '#b45309',
  ]
    .map((c, i) => `<path d="M${i * 24 + 2} 2H${i * 24 + 22}L${i * 24 + 12} 15Z" fill="${c}"/>`)
    .join('')}</svg>`,
)

const WAVES = svgUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="10" viewBox="0 0 40 10"><path d="M0 6Q10 0 20 6T40 6V10H0Z" fill="#0b7285"/><path d="M0 8Q10 3 20 8T40 8" stroke="#66c7d3" stroke-width="1.4" fill="none"/></svg>`,
)

const KNIT = svgUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="8" viewBox="0 0 16 8"><rect width="16" height="8" fill="#1d4e89"/><path d="M0 2L4 6L8 2L12 6L16 2" stroke="#dbe8f6" stroke-width="1.5" fill="none"/></svg>`,
)

// ---------- temas ----------

const CLASSIC_COLUMNS = ['#1d5fb4', '#b4233c', '#17734a', '#a35400', '#6d3fa6'] as const

const standardWelcome = (emoji: string) => (name: string) => `${emoji ? `${emoji} ` : ''}Você está dentro, ${name}!`

export const THEMES: Record<ThemeKey, ThemeDef> = {
  classico: {
    key: 'classico',
    label: 'Clássico',
    description: 'Neutro, para qualquer ocasião',
    palette: {
      background: '#f6f7f9',
      foreground: '#161a23',
      card: '#ffffff',
      muted: '#eef0f4',
      mutedForeground: '#545b69',
      primary: '#4338ca',
      festive: '#c0265e',
      gold: '#f0b429',
      goldForeground: '#3d2c00',
      goldSoft: '#fdf3d0',
      secondary: '#eceef3',
      accent: '#eceafd',
      accentForeground: '#2e2790',
      border: '#e2e5eb',
      input: '#cdd2dc',
      ring: '#4338ca',
      columns: CLASSIC_COLUMNS,
    },
    decor: {
      emoji: '',
      pattern: 'none',
      ribbon:
        'linear-gradient(90deg, var(--col-b) 0 20%, var(--col-i) 20% 40%, var(--col-n) 40% 60%, var(--col-g) 60% 80%, var(--col-o) 80%)',
      ribbonHeight: 4,
    },
    texts: {
      farewell: null,
      cheer: 'Que sorte!',
      waiting: 'Esperando os jogadores entrarem…',
      defaultRoomName: 'Nosso bingo',
      welcome: standardWelcome(''),
    },
  },
  natal: {
    key: 'natal',
    label: 'Natal',
    description: 'Verde-pinheiro, vermelho e dourado',
    palette: {
      background: '#fbf7ef',
      foreground: '#1c2621',
      card: '#ffffff',
      muted: '#f1ebdd',
      mutedForeground: '#5a6560',
      primary: '#1b5e3b',
      festive: '#b3263e',
      gold: '#e3b23c',
      goldForeground: '#3b2a00',
      goldSoft: '#fbefc4',
      secondary: '#efe7d6',
      accent: '#e6efe8',
      accentForeground: '#143f29',
      border: '#e3dacb',
      input: '#d6cbb7',
      ring: '#1b5e3b',
      columns: CLASSIC_COLUMNS,
    },
    decor: {
      emoji: '🎄',
      pattern: tile(
        180,
        snowflake(30, 34, 9, '#1b5e3b', 0.09) +
          snowflake(128, 92, 7, '#1b5e3b', 0.08) +
          snowflake(60, 150, 6, '#1b5e3b', 0.08) +
          sparkle(150, 26, 6, '#e3b23c', 0.38) +
          sparkle(96, 40, 4, '#e3b23c', 0.32) +
          dot(20, 100, 2.5, '#b3263e', 0.18) +
          dot(160, 160, 3, '#b3263e', 0.16),
      ),
      ribbon:
        'repeating-linear-gradient(135deg, var(--festive) 0 10px, #ffffff 10px 14px, var(--primary) 14px 24px, #ffffff 24px 28px)',
      ribbonHeight: 6,
    },
    texts: {
      farewell: 'Feliz Natal!',
      cheer: 'Que presente!',
      waiting: 'Esperando a família entrar…',
      defaultRoomName: 'Bingo de Natal',
      welcome: standardWelcome('🎄'),
    },
  },
  ano_novo: {
    key: 'ano_novo',
    label: 'Ano Novo',
    description: 'Azul-noite, dourado e brilho',
    palette: {
      background: '#f7f6fb',
      foreground: '#151829',
      card: '#ffffff',
      muted: '#eeedf5',
      mutedForeground: '#565a70',
      primary: '#1f2a5c',
      festive: '#9d2a6f',
      gold: '#e0b13a',
      goldForeground: '#3a2a00',
      goldSoft: '#f8efd2',
      secondary: '#ecebf3',
      accent: '#e8eaf5',
      accentForeground: '#1f2a5c',
      border: '#e2e0ec',
      input: '#cfcce0',
      ring: '#1f2a5c',
      columns: ['#1f5fae', '#a3246b', '#0f6e6a', '#9a5a00', '#7a3aa8'],
    },
    decor: {
      emoji: '🥂',
      pattern: tile(
        170,
        sparkle(28, 30, 8, '#e0b13a', 0.32) +
          sparkle(120, 70, 5, '#e0b13a', 0.28) +
          sparkle(62, 138, 6, '#e0b13a', 0.28) +
          sparkle(150, 150, 4, '#9d2a6f', 0.14) +
          dot(90, 22, 2, '#1f2a5c', 0.15) +
          dot(18, 100, 2.5, '#1f2a5c', 0.12) +
          dot(140, 118, 1.8, '#1f2a5c', 0.15),
      ),
      ribbon: 'linear-gradient(90deg, var(--primary), var(--gold) 30%, var(--festive) 50%, var(--gold) 70%, var(--primary))',
      ribbonHeight: 5,
    },
    texts: {
      farewell: 'Feliz Ano Novo!',
      cheer: 'Começou o ano com sorte!',
      waiting: 'Esperando os convidados entrarem…',
      defaultRoomName: 'Bingo de Ano Novo',
      welcome: standardWelcome('🥂'),
    },
  },
  pascoa: {
    key: 'pascoa',
    label: 'Páscoa',
    description: 'Lilás, rosa e tons pastel',
    palette: {
      background: '#fbf8fd',
      foreground: '#241b2e',
      card: '#ffffff',
      muted: '#f3edf8',
      mutedForeground: '#625873',
      primary: '#6a3d9a',
      festive: '#b2346d',
      gold: '#f2c94c',
      goldForeground: '#3d2d00',
      goldSoft: '#fdf4d3',
      secondary: '#f1eaf7',
      accent: '#efe8f8',
      accentForeground: '#4a2a72',
      border: '#e8def1',
      input: '#d6c9e4',
      ring: '#6a3d9a',
      columns: ['#3c66b8', '#b2336a', '#257a50', '#a0520a', '#7a45b0'],
    },
    decor: {
      emoji: '🐣',
      pattern: tile(
        180,
        egg(30, 34, '#6a3d9a', 0.1, -15) +
          egg(132, 58, '#b2346d', 0.1, 12) +
          egg(80, 128, '#f2c94c', 0.35, -8) +
          egg(160, 150, '#257a50', 0.1, 20) +
          dot(100, 30, 2.5, '#b2346d', 0.15) +
          dot(24, 150, 2.5, '#6a3d9a', 0.15),
      ),
      ribbon:
        'repeating-linear-gradient(90deg, #c9b4e6 0 24px, #b9e2cb 24px 48px, #f7df91 48px 72px, #f3bcd3 72px 96px)',
      ribbonHeight: 6,
    },
    texts: {
      farewell: 'Feliz Páscoa!',
      cheer: 'Achou o ovo de ouro!',
      waiting: 'Esperando a família entrar…',
      defaultRoomName: 'Bingo de Páscoa',
      welcome: standardWelcome('🐣'),
    },
  },
  festa_junina: {
    key: 'festa_junina',
    label: 'Festa Junina',
    description: 'Bandeirinhas, fogueira e xadrez',
    palette: {
      background: '#fdf7ec',
      foreground: '#2a1d10',
      card: '#ffffff',
      muted: '#f5ecdc',
      mutedForeground: '#6a5a48',
      primary: '#a63d12',
      festive: '#1d5fa8',
      gold: '#f2b632',
      goldForeground: '#3d2a00',
      goldSoft: '#fcefc8',
      secondary: '#f3e8d4',
      accent: '#fbe9dc',
      accentForeground: '#6e2a0b',
      border: '#eadcc4',
      input: '#dccaa9',
      ring: '#a63d12',
      columns: ['#1d5fa8', '#c0263a', '#2e7d32', '#ad4f06', '#7b3fa0'],
    },
    decor: {
      emoji: '🌽',
      pattern:
        'repeating-linear-gradient(0deg, rgb(166 61 18 / 0.045) 0 14px, transparent 14px 28px), repeating-linear-gradient(90deg, rgb(166 61 18 / 0.045) 0 14px, transparent 14px 28px)',
      ribbon: `${BUNTING} repeat-x left top`,
      ribbonHeight: 16,
    },
    texts: {
      farewell: 'Viva São João!',
      cheer: 'Arrasou no arraiá!',
      waiting: 'Esperando o povo chegar no arraiá…',
      defaultRoomName: 'Bingo do Arraiá',
      welcome: (name) => `🌽 Você está no arraiá, ${name}!`,
    },
  },
  verao: {
    key: 'verao',
    label: 'Verão',
    description: 'Mar, sol e coral',
    palette: {
      background: '#f3fbfb',
      foreground: '#0f2a2e',
      card: '#ffffff',
      muted: '#e6f4f4',
      mutedForeground: '#4a6467',
      primary: '#0b7285',
      festive: '#c2410c',
      gold: '#fcc419',
      goldForeground: '#3d2e00',
      goldSoft: '#fff3c4',
      secondary: '#e3f2f2',
      accent: '#def3f3',
      accentForeground: '#0a4f5c',
      border: '#d5ebeb',
      input: '#bcdcdc',
      ring: '#0b7285',
      columns: ['#1967b3', '#c2255c', '#087f5b', '#a65000', '#6741d9'],
    },
    decor: {
      emoji: '☀️',
      pattern: tile(
        180,
        dot(34, 36, 9, '#fcc419', 0.3) +
          dot(140, 120, 6, '#fcc419', 0.28) +
          `<path d="M70 90q8-6 16 0t16 0" stroke="#0b7285" stroke-opacity=".14" stroke-width="2.5" fill="none" stroke-linecap="round"/>` +
          `<path d="M20 150q8-6 16 0t16 0" stroke="#0b7285" stroke-opacity=".12" stroke-width="2.5" fill="none" stroke-linecap="round"/>` +
          `<path d="M120 30q8-6 16 0t16 0" stroke="#0b7285" stroke-opacity=".12" stroke-width="2.5" fill="none" stroke-linecap="round"/>` +
          dot(100, 160, 2.5, '#c2410c', 0.18),
      ),
      ribbon: `${WAVES} repeat-x left bottom`,
      ribbonHeight: 10,
    },
    texts: {
      farewell: 'Bom verão!',
      cheer: 'Que onda!',
      waiting: 'Esperando a turma entrar…',
      defaultRoomName: 'Bingo de Verão',
      welcome: standardWelcome('☀️'),
    },
  },
  inverno: {
    key: 'inverno',
    label: 'Inverno',
    description: 'Azul-gelo, flocos e chocolate quente',
    palette: {
      background: '#f2f6fb',
      foreground: '#14213a',
      card: '#ffffff',
      muted: '#e7eef7',
      mutedForeground: '#4f5f78',
      primary: '#1d4e89',
      festive: '#a3264b',
      gold: '#e2b746',
      goldForeground: '#3a2b00',
      goldSoft: '#f7efd3',
      secondary: '#e6edf6',
      accent: '#e2ecf8',
      accentForeground: '#163c6a',
      border: '#d9e3ef',
      input: '#c2d0e2',
      ring: '#1d4e89',
      columns: ['#1d5fb4', '#a3245d', '#0f6d68', '#93560a', '#5b45b0'],
    },
    decor: {
      emoji: '❄️',
      pattern: tile(
        190,
        snowflake(34, 40, 11, '#1d4e89', 0.08) +
          snowflake(140, 100, 8, '#1d4e89', 0.07) +
          snowflake(70, 160, 7, '#1d4e89', 0.07) +
          snowflake(165, 22, 5, '#1d4e89', 0.07) +
          dot(100, 50, 2, '#1d4e89', 0.12) +
          dot(20, 110, 2, '#1d4e89', 0.12),
      ),
      ribbon: `${KNIT} repeat-x left top`,
      ribbonHeight: 8,
    },
    texts: {
      farewell: 'Fique quentinho!',
      cheer: 'Esquentou!',
      waiting: 'Esperando a família entrar…',
      defaultRoomName: 'Bingo de Inverno',
      welcome: standardWelcome('❄️'),
    },
  },
  aniversario: {
    key: 'aniversario',
    label: 'Aniversário',
    description: 'Rosa, roxo e confete',
    palette: {
      background: '#fff8fb',
      foreground: '#2a1422',
      card: '#ffffff',
      muted: '#fbedf4',
      mutedForeground: '#6b5563',
      primary: '#c2185b',
      festive: '#6d28d9',
      gold: '#f6c244',
      goldForeground: '#3d2c00',
      goldSoft: '#fff1c9',
      secondary: '#faeaf2',
      accent: '#fde6f0',
      accentForeground: '#8a1043',
      border: '#f2dbe6',
      input: '#e5c6d5',
      ring: '#c2185b',
      columns: ['#1f63c2', '#c2185b', '#13795b', '#ad4f06', '#7c3aed'],
    },
    decor: {
      emoji: '🎂',
      pattern: tile(
        170,
        confetti(26, 30, '#c2185b', 30) +
          confetti(110, 24, '#6d28d9', -20) +
          confetti(150, 92, '#13795b', 50) +
          confetti(60, 104, '#f6c244', -40) +
          confetti(30, 150, '#1f63c2', 15) +
          confetti(128, 150, '#c2185b', -60) +
          dot(84, 60, 2.5, '#6d28d9', 0.2) +
          dot(160, 40, 2, '#f6c244', 0.5),
      ),
      ribbon:
        'repeating-linear-gradient(90deg, #c2185b 0 16px, #f6c244 16px 32px, #6d28d9 32px 48px, #13795b 48px 64px, #1f63c2 64px 80px)',
      ribbonHeight: 5,
    },
    texts: {
      farewell: 'Parabéns pra você!',
      cheer: 'Que festa!',
      waiting: 'Esperando os convidados entrarem…',
      defaultRoomName: 'Bingo de Aniversário',
      welcome: standardWelcome('🎂'),
    },
  },
}

/** Valor vindo do banco (ou ausente/desconhecido) → tema válido; desconhecido = neutro. */
export function resolveTheme(value: unknown): ThemeKey {
  return typeof value === 'string' && (THEME_KEYS as readonly string[]).includes(value)
    ? (value as ThemeKey)
    : DEFAULT_THEME
}

export function getTheme(value: unknown): ThemeDef {
  return THEMES[resolveTheme(value)]
}

/** "Fim de jogo! Feliz Natal!" (neutro: "Fim de jogo! Obrigado por jogar!"). */
export function finishTitle(value: unknown): string {
  return `Fim de jogo! ${getTheme(value).texts.farewell ?? 'Obrigado por jogar!'}`
}

/** "Obrigado por jogar, Juju! Feliz Natal!" (neutro sem saudação). */
export function thanksLine(value: unknown, name: string | null | undefined): string {
  const f = getTheme(value).texts.farewell
  return `Obrigado por jogar${name ? `, ${name}` : ''}!${f ? ` ${f}` : ''}`
}

/** É um nome sugerido por algum tema (o organizador ainda não personalizou)? */
export function isDefaultRoomName(name: string): boolean {
  const n = name.trim()
  return n === '' || THEME_KEYS.some((k) => THEMES[k].texts.defaultRoomName === n)
}
