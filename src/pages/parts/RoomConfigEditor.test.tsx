import { useState } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { defaultForm, type RoomForm } from '@/lib/config'
import { RoomConfigEditor } from './RoomConfigEditor'

let latest: RoomForm | null = null

function Harness({ showName = true, showPreview = true }: { showName?: boolean; showPreview?: boolean }) {
  const [form, setForm] = useState<RoomForm>(defaultForm)
  return (
    <RoomConfigEditor
      showName={showName}
      showPreview={showPreview}
      value={form}
      onChange={(f) => {
        latest = f
        setForm(f)
      }}
      errors={null}
    />
  )
}

function preset(name: RegExp) {
  return within(screen.getByTestId('presets')).getByRole('button', { name })
}

describe('RoomConfigEditor presets', () => {
  it('shows the selected preset (aria-pressed) and what will be played', () => {
    render(<Harness />)
    expect(preset(/^Padrão/)).toHaveAttribute('aria-pressed', 'true')
    expect(preset(/Só cartela cheia/)).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('preset-current')).toHaveTextContent('Vai ser jogado: Padrão (4 etapas)')
  })

  it('bug: toggling room options must not block the preset (applied without a confirmation)', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('switch', { name: /Pausar quando alguém ganhar/ }))
    fireEvent.click(screen.getByRole('switch', { name: /Entrar depois do início/ }))
    fireEvent.click(screen.getByRole('switch', { name: /Marcação manual/ }))
    fireEvent.click(preset(/Só cartela cheia/))
    expect(screen.queryByText('Trocar as etapas?')).toBeNull()
    expect(latest?.config.stages.map((s) => s.pattern_key)).toEqual(['full'])
    expect(latest?.config).toMatchObject({ auto_pause_on_win: false, allow_late_join: true, manual_marking: true })
    expect(preset(/Só cartela cheia/)).toHaveAttribute('aria-pressed', 'true')
    expect(preset(/^Padrão/)).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('preset-current')).toHaveTextContent('Só cartela cheia (1 etapa)')
  })

  it('asks before replacing stages the organizer edited', () => {
    render(<Harness />)
    // remove the 1st stage → custom stages
    fireEvent.click(screen.getAllByRole('button', { name: 'Remover etapa' })[0])
    expect(screen.getByTestId('preset-current')).toHaveTextContent('Etapas personalizadas (3 etapas)')
    expect(screen.getByTestId('presets').querySelector('[aria-pressed="true"]')).toBeNull()
    fireEvent.click(preset(/Rápido/))
    expect(screen.getByText('Trocar as etapas?')).toBeInTheDocument()
    expect(latest?.config.stages).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: 'Usar o modelo' }))
    expect(latest?.config.stages.map((s) => s.pattern_key)).toEqual(['line_h', 'full'])
  })

  it('manual marking toggle is off by default', () => {
    render(<Harness />)
    expect(screen.getByRole('switch', { name: /Marcação manual/ })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByText(/Cada jogador toca nos números que saírem para marcar/)).toBeInTheDocument()
  })
})

describe('RoomConfigEditor theme picker', () => {
  it('radio group with every theme, classico checked by default, live preview', () => {
    render(<Harness />)
    const radios = within(screen.getByTestId('theme-picker')).getAllByRole('radio')
    expect(radios).toHaveLength(8)
    expect(screen.getByRole('radio', { name: 'Clássico' })).toBeChecked()
    expect(screen.getByTestId('theme-preview')).toHaveAttribute('data-preview-theme', 'classico')
    expect(screen.getByText('Prévia: tema Clássico')).toBeInTheDocument()
  })

  it('choosing a theme updates the form, the preview and the suggested room name', () => {
    render(<Harness />)
    expect(screen.getByLabelText('Nome da sala')).toHaveValue('Nosso bingo')
    fireEvent.click(screen.getByRole('radio', { name: 'Páscoa' }))
    expect(latest?.config.theme).toBe('pascoa')
    expect(latest?.name).toBe('Bingo de Páscoa')
    expect(screen.getByRole('radio', { name: 'Páscoa' })).toBeChecked()
    expect(screen.getByTestId('theme-preview')).toHaveAttribute('data-preview-theme', 'pascoa')
    expect(screen.getByTestId('theme-preview').querySelector('[data-theme="pascoa"]')).not.toBeNull()
    // a name the organizer typed is never overwritten
    fireEvent.change(screen.getByLabelText('Nome da sala'), { target: { value: 'Bingo da Vó' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Natal' }))
    expect(latest?.config.theme).toBe('natal')
    expect(latest?.name).toBe('Bingo da Vó')
  })

  it('theme does not touch the stages/preset selection', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('radio', { name: 'Festa Junina' }))
    expect(screen.queryByText('Trocar as etapas?')).toBeNull()
    expect(preset(/^Padrão/)).toHaveAttribute('aria-pressed', 'true')
  })

  it('edit mode (no name field): no preview card, theme still selectable', () => {
    render(<Harness showName={false} showPreview={false} />)
    expect(screen.queryByTestId('theme-preview')).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'Inverno' }))
    expect(latest?.config.theme).toBe('inverno')
  })
})
