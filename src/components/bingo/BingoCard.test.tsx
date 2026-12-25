import { fireEvent, render, screen, within } from '@testing-library/react'
import { vi } from 'vitest'
import { BingoCard } from './BingoCard'

const CARD = [
  3, 18, 33, 49, 62,
  7, 21, 36, 51, 66,
  9, 24, 0, 55, 68,
  12, 27, 41, 57, 71,
  14, 30, 44, 60, 75,
]

function cell(container: HTMLElement, index: number): HTMLElement {
  const el = container.querySelector<HTMLElement>(`[role="cell"][data-index="${index}"]`)
  if (!el) throw new Error(`cell ${index} not found`)
  return el
}

describe('BingoCard', () => {
  it('renders B I N G O headers and 25 cells in row-major order', () => {
    const { container } = render(<BingoCard numbers={CARD} drawn={new Set()} cardNo={4} />)
    const table = screen.getByRole('table', { name: 'Cartela nº 4' })
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['B', 'I', 'N', 'G', 'O'])
    expect(within(table).getAllByRole('cell')).toHaveLength(25)
    expect(cell(container, 1)).toHaveAttribute('data-number', '18')
    expect(cell(container, 5)).toHaveAttribute('aria-label', 'B 7, não sorteado')
  })

  it('marks drawn cells with data-state and aria-label (not only color)', () => {
    const { container } = render(<BingoCard numbers={CARD} drawn={new Set([7, 66, 99])} />)
    const b7 = cell(container, 5)
    expect(b7).toHaveAttribute('data-state', 'drawn')
    expect(b7).toHaveAttribute('aria-label', 'B 7, sorteado')
    expect(b7.querySelector('[data-slot="stamp"]')).not.toBeNull()
    expect(cell(container, 9)).toHaveAttribute('aria-label', 'O 66, sorteado')
    expect(cell(container, 0)).toHaveAttribute('data-state', 'open')
    expect(container.querySelectorAll('[data-state="drawn"]')).toHaveLength(2)
  })

  it('shows the free center as marked "LIVRE"', () => {
    const { container } = render(<BingoCard numbers={CARD} drawn={new Set()} />)
    const center = cell(container, 12)
    expect(center).toHaveAttribute('data-state', 'free')
    expect(center).toHaveAttribute('aria-label', 'Espaço livre, marcado')
    expect(center).toHaveTextContent('LIVRE')
  })

  it('highlights the last drawn number', () => {
    const { container } = render(<BingoCard numbers={CARD} drawn={new Set([7, 21])} lastNumber={21} />)
    const i21 = cell(container, 6)
    expect(i21).toHaveAttribute('data-last', 'true')
    expect(i21).toHaveAttribute('aria-label', 'I 21, sorteado, último número')
    expect(i21).toHaveTextContent('último')
    expect(container.querySelectorAll('[data-last]')).toHaveLength(1)
  })

  it('applies hint and winning masks', () => {
    const row1 = 0b11111 << 5
    const corners = (1 << 0) | (1 << 4) | (1 << 20) | (1 << 24)
    const { container } = render(
      <BingoCard numbers={CARD} drawn={new Set([3, 62, 14, 75])} hintMask={row1} winningMask={corners} />,
    )
    expect(container.querySelectorAll('[data-hint]')).toHaveLength(5)
    expect(cell(container, 5)).toHaveAttribute('aria-label', 'B 7, não sorteado, falta para o padrão')
    expect(container.querySelectorAll('[data-winning]')).toHaveLength(4)
    expect(cell(container, 24)).toHaveAttribute('aria-label', 'O 75, sorteado, padrão vencedor')
  })

  it.each([
    [3, 'Faltam 3'],
    [1, 'Falta 1!'],
    [0, 'Completa!'],
  ])('missing=%i shows "%s"', (missing, text) => {
    render(<BingoCard numbers={CARD} drawn={new Set()} missing={missing} />)
    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it('shows no missing text when missing is null', () => {
    const { container } = render(<BingoCard numbers={CARD} drawn={new Set()} missing={null} />)
    expect(container.querySelector('[data-slot="bingo-card-missing"]')).toBeNull()
  })

  describe('manual marking', () => {
    const FREE = 1 << 12
    it('stamps the MARKED cells (not the drawn ones) and hides the "último" ring', () => {
      const { container } = render(
        <BingoCard numbers={CARD} drawn={new Set([7, 21])} lastNumber={21} markedMask={FREE | (1 << 5)} />,
      )
      expect(container.querySelector('[data-slot="bingo-card"]')).toHaveAttribute('data-mode', 'manual')
      expect(cell(container, 5)).toHaveAttribute('data-state', 'marked')
      expect(cell(container, 5)).toHaveAttribute('aria-label', 'B 7, marcado')
      expect(cell(container, 6)).toHaveAttribute('data-state', 'open') // drawn but not marked
      expect(cell(container, 6)).toHaveAttribute('aria-label', 'I 21, não marcado')
      expect(container.querySelectorAll('[data-slot="stamp"]')).toHaveLength(1)
      expect(container.querySelector('[data-last]')).toBeNull()
      expect(container.querySelector('[data-slot="last-ring"]')).toBeNull()
      expect(screen.queryAllByRole('button')).toHaveLength(0) // not interactive without a handler
    })

    it('cells are toggle buttons when a handler is given (keyboard accessible, aria-pressed)', () => {
      const onToggle = vi.fn()
      const { container } = render(
        <BingoCard numbers={CARD} drawn={new Set()} markedMask={FREE | (1 << 5)} onCellToggle={onToggle} />,
      )
      const buttons = screen.getAllByRole('button')
      expect(buttons).toHaveLength(24) // free center is not a button
      const b7 = screen.getByRole('button', { name: 'B 7, marcado' })
      expect(b7).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(b7)
      expect(onToggle).toHaveBeenLastCalledWith(5, false)
      const b3 = screen.getByRole('button', { name: 'B 3, não marcado' })
      expect(b3).toHaveAttribute('aria-pressed', 'false')
      b3.focus()
      expect(b3).toHaveFocus()
      fireEvent.click(b3)
      expect(onToggle).toHaveBeenLastCalledWith(0, true)
      expect(cell(container, 0)).toHaveAttribute('role', 'cell')
    })

    it('pending cells show a waiting state and ignore taps; disabled cards ignore all taps', () => {
      const onToggle = vi.fn()
      const { container, rerender } = render(
        <BingoCard numbers={CARD} drawn={new Set()} markedMask={FREE} onCellToggle={onToggle} pendingMask={1 << 0} />,
      )
      expect(cell(container, 0)).toHaveAttribute('data-pending', 'true')
      expect(cell(container, 0).querySelector('[data-slot="pending"]')).not.toBeNull()
      const b3 = screen.getByRole('button', { name: 'B 3, não marcado, aguardando confirmação' })
      fireEvent.click(b3)
      expect(onToggle).not.toHaveBeenCalled()
      rerender(<BingoCard numbers={CARD} drawn={new Set()} markedMask={FREE} onCellToggle={onToggle} interactionDisabled />)
      for (const b of screen.getAllByRole('button')) expect(b).toBeDisabled()
    })

    it('automatic mode is unchanged (no buttons, drawn = stamp)', () => {
      const { container } = render(<BingoCard numbers={CARD} drawn={new Set([7])} onCellToggle={vi.fn()} />)
      expect(container.querySelector('[data-slot="bingo-card"]')).toHaveAttribute('data-mode', 'auto')
      expect(screen.queryAllByRole('button')).toHaveLength(0)
      expect(cell(container, 5)).toHaveAttribute('data-state', 'drawn')
    })
  })
})
