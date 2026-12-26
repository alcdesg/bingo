/** Gera as variáveis CSS de cada tema a partir de themes.ts (fonte única). */
import type { ThemeKey } from '@/types/contracts'
import { SHARED_COLORS, THEME_KEYS, THEMES, type ThemeDef } from './themes'

/** Variáveis CSS (nome → valor) de um tema; os nomes são os de src/index.css. */
export function themeVars(t: ThemeDef): Record<string, string> {
  const p = t.palette
  return {
    '--background': p.background,
    '--foreground': p.foreground,
    '--card': p.card,
    '--card-foreground': p.foreground,
    '--popover': p.card,
    '--popover-foreground': p.foreground,
    '--primary': p.primary,
    '--primary-foreground': SHARED_COLORS.onColor,
    '--festive': p.festive,
    '--festive-foreground': SHARED_COLORS.onColor,
    '--gold': p.gold,
    '--gold-foreground': p.goldForeground,
    '--gold-soft': p.goldSoft,
    '--secondary': p.secondary,
    '--secondary-foreground': p.foreground,
    '--muted': p.muted,
    '--muted-foreground': p.mutedForeground,
    '--accent': p.accent,
    '--accent-foreground': p.accentForeground,
    '--destructive': SHARED_COLORS.destructive,
    '--destructive-foreground': SHARED_COLORS.onColor,
    '--success': SHARED_COLORS.success,
    '--success-foreground': SHARED_COLORS.onColor,
    '--warning': SHARED_COLORS.warning,
    '--warning-foreground': SHARED_COLORS.onColor,
    '--border': p.border,
    '--input': p.input,
    '--ring': p.ring,
    '--col-b': p.columns[0],
    '--col-i': p.columns[1],
    '--col-n': p.columns[2],
    '--col-g': p.columns[3],
    '--col-o': p.columns[4],
    '--theme-pattern': t.decor.pattern,
    '--theme-ribbon': t.decor.ribbon,
    '--theme-ribbon-height': `${t.decor.ribbonHeight}px`,
  }
}

/**
 * Folha de estilo com um bloco por tema: `[data-theme="natal"] { --primary: … }`.
 * Vale para <html> (tela inteira, portais incluídos) e para qualquer elemento
 * (prévia do tema na criação da sala, cartões do seletor).
 */
export function themeCss(keys: readonly ThemeKey[] = THEME_KEYS): string {
  return keys
    .map((k) => {
      const body = Object.entries(themeVars(THEMES[k]))
        .map(([name, value]) => `  ${name}: ${value};`)
        .join('\n')
      return `:root[data-theme="${k}"],\n[data-theme="${k}"] {\n${body}\n}`
    })
    .join('\n')
}

const STYLE_ID = 'bingo-themes'

/** Injeta a folha dos temas uma vez (antes do primeiro render). */
export function installThemeStyles(doc: Document = document): void {
  if (doc.getElementById(STYLE_ID)) return
  const el = doc.createElement('style')
  el.id = STYLE_ID
  el.textContent = themeCss()
  doc.head.appendChild(el)
}
