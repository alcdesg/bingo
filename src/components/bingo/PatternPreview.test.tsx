import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { PatternPreview } from './PatternPreview'
import { PatternEditor } from './PatternEditor'
import { ConnectionBadge } from './ConnectionBadge'
import { StatusPill } from './StatusPill'
import { rpcErrorMessage, RPC_ERROR_MESSAGES } from './messages'

const CORNERS = (1 << 0) | (1 << 4) | (1 << 20) | (1 << 24)

function onCells(container: HTMLElement): number[] {
  return Array.from(container.querySelectorAll('[data-slot="pattern-cell"][data-on]')).map((el) =>
    Number(el.getAttribute('data-index')),
  )
}

describe('PatternPreview', () => {
  it('renders the mask bits as filled cells', () => {
    const { container } = render(<PatternPreview masks={[CORNERS]} label="Quatro cantos" />)
    expect(screen.getByRole('img', { name: 'Quatro cantos' })).toBeInTheDocument()
    expect(container.querySelectorAll('[data-slot="pattern-cell"]')).toHaveLength(25)
    expect(onCells(container)).toEqual([0, 4, 20, 24])
  })

  it('cycles through alternatives', () => {
    vi.useFakeTimers()
    try {
      const rows = [0b11111, 0b11111 << 5]
      const { container } = render(<PatternPreview masks={rows} label="Linha" />)
      expect(screen.getByRole('img', { name: 'Linha (2 variações)' })).toBeInTheDocument()
      expect(onCells(container)).toEqual([0, 1, 2, 3, 4])
      act(() => {
        vi.advanceTimersByTime(1300)
      })
      expect(onCells(container)).toEqual([5, 6, 7, 8, 9])
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not cycle when animate=false', () => {
    vi.useFakeTimers()
    try {
      const { container } = render(<PatternPreview masks={[1, 2]} animate={false} />)
      act(() => {
        vi.advanceTimersByTime(5000)
      })
      expect(onCells(container)).toEqual([0])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('PatternEditor', () => {
  function Harness({ initial, spy }: { initial: number; spy: (m: number) => void }) {
    const [v, setV] = useState(initial)
    return (
      <PatternEditor
        value={v}
        onChange={(m) => {
          spy(m)
          setV(m)
        }}
      />
    )
  }

  it('toggles bits (including the free center)', async () => {
    const user = userEvent.setup()
    const spy = vi.fn()
    render(<Harness initial={0} spy={spy} />)
    expect(screen.getByText('Selecione pelo menos 1 casa.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Linha 1, coluna B' }))
    expect(spy).toHaveBeenLastCalledWith(1)
    await user.click(screen.getByRole('button', { name: 'Linha 3, coluna N (espaço livre)' }))
    expect(spy).toHaveBeenLastCalledWith(1 | (1 << 12))
    expect(screen.getByRole('button', { name: 'Linha 3, coluna N (espaço livre)' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('2 casas selecionadas')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Linha 1, coluna B' }))
    expect(spy).toHaveBeenLastCalledWith(1 << 12)
    await user.click(screen.getByRole('button', { name: 'Linha 5, coluna O' }))
    expect(spy).toHaveBeenLastCalledWith((1 << 12) | (1 << 24))

    await user.click(screen.getByRole('button', { name: 'Marcar todas' }))
    expect(spy).toHaveBeenLastCalledWith((1 << 25) - 1)
    await user.click(screen.getByRole('button', { name: 'Limpar' }))
    expect(spy).toHaveBeenLastCalledWith(0)
  })
})

describe('ConnectionBadge / StatusPill', () => {
  it.each([
    ['live', 'Ao vivo'],
    ['connecting', 'Conectando…'],
    ['reconnecting', 'Reconectando…'],
    ['offline', 'Sem conexão'],
  ] as const)('%s → %s', (state, text) => {
    render(<ConnectionBadge state={state} />)
    expect(screen.getByRole('status')).toHaveTextContent(text)
  })

  it.each([
    ['lobby', null, 'Aguardando início'],
    ['running', null, 'Em andamento'],
    ['paused', 'manual', 'Pausado'],
    ['paused', 'stage_won', 'Pausado — temos ganhador!'],
    ['finished', null, 'Encerrado'],
  ] as const)('%s/%s → %s', (status, reason, text) => {
    const { container } = render(<StatusPill status={status} pauseReason={reason} />)
    expect(container.textContent).toBe(text)
  })

  it('maps every RPC error code', () => {
    expect(Object.keys(RPC_ERROR_MESSAGES)).toHaveLength(16)
    expect(rpcErrorMessage('number_not_drawn')).toBe('Esse número ainda não saiu.')
    expect(rpcErrorMessage('room_locked')).toMatch(/não aceita novos jogadores/)
    expect(rpcErrorMessage('weird')).toMatch(/Algo deu errado/)
  })
})
