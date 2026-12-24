import { render, screen, within } from '@testing-library/react'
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
})
