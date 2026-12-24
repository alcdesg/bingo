import { render, screen } from '@testing-library/react'
import { NumberBoard } from './NumberBoard'
import { RecentDraws } from './RecentDraws'
import { BallDisplay } from './BallDisplay'

describe('NumberBoard', () => {
  it('renders 75 numbers in 5 rows and counts drawn', () => {
    const { container } = render(<NumberBoard drawn={[7, 21, 75]} last={75} />)
    expect(screen.getAllByRole('rowheader').map((r) => r.textContent)).toEqual(['B', 'I', 'N', 'G', 'O'])
    expect(screen.getAllByRole('cell')).toHaveLength(75)
    expect(container.querySelector('[data-slot="number-board-count"]')).toHaveTextContent('3/75')
    expect(container.querySelectorAll('[data-drawn]')).toHaveLength(3)
    expect(container.querySelector('[data-number="75"]')).toHaveAttribute('data-last', 'true')
    expect(container.querySelector('[data-number="7"]')).toHaveAttribute('aria-label', 'B 7, sorteado')
    expect(container.querySelector('[data-number="8"]')).toHaveAttribute('aria-label', 'B 8, não sorteado')
  })

  it('shows 0/75 when nothing was drawn', () => {
    const { container } = render(<NumberBoard drawn={[]} />)
    expect(container.querySelector('[data-slot="number-board-count"]')).toHaveTextContent('0/75')
  })
})

describe('RecentDraws', () => {
  it('lists most recent first, limited by max', () => {
    render(<RecentDraws drawn={[1, 2, 3, 4, 5, 6]} max={3} />)
    const items = screen.getAllByRole('listitem')
    expect(items.map((i) => i.getAttribute('data-number'))).toEqual(['6', '5', '4'])
    expect(items[0]).toHaveAttribute('aria-label', 'B 6, mais recente')
  })

  it('has an empty state', () => {
    render(<RecentDraws drawn={[]} />)
    expect(screen.getByText('Nenhum número sorteado ainda.')).toBeInTheDocument()
  })
})

describe('BallDisplay', () => {
  it('shows letter and number', () => {
    render(<BallDisplay number={47} seq={3} />)
    expect(screen.getByRole('status')).toHaveTextContent('Número sorteado: G 47')
  })

  it('shows waiting text when null', () => {
    render(<BallDisplay number={null} />)
    expect(screen.getByRole('status')).toHaveTextContent('Aguardando sorteio')
  })
})
