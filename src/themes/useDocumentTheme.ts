import { useEffect } from 'react'
import type { ThemeKey } from '@/types/contracts'
import { DEFAULT_THEME, THEMES, resolveTheme } from './themes'

/**
 * Pilha de pedidos de tema da página (telas aninhadas: convite → jogo; painel →
 * editar etapas). Vale o de maior prioridade (empate: o mais recente); sem pedidos = neutro. Só muda o DOM
 * (`<html data-theme>` e a cor da barra do navegador) — nada é guardado no
 * navegador: o tema vem sempre do banco (docs/architecture.md §13).
 */
const stack: { id: number; theme: ThemeKey; priority: number }[] = []
let nextId = 1

/** Prioridade: convite (1) < snapshot da sala (2) < prévia ao editar (3). Empate: o mais recente. */
export const THEME_PRIORITY = { lookup: 1, room: 2, preview: 3 } as const

function top(): ThemeKey {
  let best: (typeof stack)[number] | null = null
  for (const e of stack) if (!best || e.priority >= best.priority) best = e
  return best?.theme ?? DEFAULT_THEME
}

function apply(doc: Document) {
  const theme = top()
  doc.documentElement.dataset.theme = theme
  const meta = doc.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', THEMES[theme].palette.background)
}

/** Para testes e diagnóstico: o tema aplicado agora. */
export function currentDocumentTheme(doc: Document = document): ThemeKey {
  return resolveTheme(doc.documentElement.dataset.theme)
}

/** Pede um tema enquanto o componente estiver montado. `null/undefined` = não pede nada. */
export function pushDocumentTheme(
  theme: ThemeKey,
  priority: number = THEME_PRIORITY.room,
  doc: Document = document,
): () => void {
  const id = nextId++
  stack.push({ id, theme, priority })
  apply(doc)
  return () => {
    const i = stack.findIndex((e) => e.id === id)
    if (i >= 0) stack.splice(i, 1)
    apply(doc)
  }
}

/** Aplica o tema da sala (vindo do banco) à página inteira enquanto montado. */
export function useDocumentTheme(
  theme: ThemeKey | null | undefined,
  priority: number = THEME_PRIORITY.room,
): void {
  const key = theme == null ? null : resolveTheme(theme)
  useEffect(() => {
    if (key === null) return
    return pushDocumentTheme(key, priority)
  }, [key, priority])
}
