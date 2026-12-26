import { render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ThemeKey } from '@/types/contracts'
import { THEME_PRIORITY, currentDocumentTheme, pushDocumentTheme, useDocumentTheme } from './useDocumentTheme'

function Probe({ theme, priority }: { theme: ThemeKey | null; priority?: number }) {
  useDocumentTheme(theme, priority)
  return null
}

describe('document theme (DOM only, never stored)', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme')
  })

  it('applies while mounted and goes back to neutral on unmount', () => {
    const { rerender, unmount } = render(<Probe theme="natal" />)
    expect(currentDocumentTheme()).toBe('natal')
    rerender(<Probe theme="pascoa" />)
    expect(currentDocumentTheme()).toBe('pascoa')
    unmount()
    expect(currentDocumentTheme()).toBe('classico')
  })

  it('higher priority wins regardless of mount order (snapshot beats a stale invite lookup)', () => {
    const offRoom = pushDocumentTheme('verao', THEME_PRIORITY.room)
    const offLookup = pushDocumentTheme('natal', THEME_PRIORITY.lookup)
    expect(currentDocumentTheme()).toBe('verao')
    const offPreview = pushDocumentTheme('inverno', THEME_PRIORITY.preview)
    expect(currentDocumentTheme()).toBe('inverno')
    offPreview()
    expect(currentDocumentTheme()).toBe('verao')
    offRoom()
    expect(currentDocumentTheme()).toBe('natal')
    offLookup()
    expect(currentDocumentTheme()).toBe('classico')
  })

  it('null asks for nothing; nothing is written to web storage', () => {
    render(<Probe theme={null} />)
    expect(currentDocumentTheme()).toBe('classico')
    render(<Probe theme="festa_junina" />)
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
  })
})
