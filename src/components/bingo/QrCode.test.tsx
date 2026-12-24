import { render, screen } from '@testing-library/react'
import { QrCode } from './QrCode'
import { WinnerBanner } from './WinnerBanner'

describe('QrCode', () => {
  it('renders an SVG data-URL image', async () => {
    render(<QrCode value="https://example.com/#/sala/ABC234" size={150} alt="QR code do convite" />)
    const img = await screen.findByRole('img', { name: 'QR code do convite' })
    expect(img.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
    expect(img).toHaveAttribute('width', '150')
  })
})

describe('WinnerBanner', () => {
  it('shows winner, prize, pattern, card and tie', () => {
    render(<WinnerBanner playerName="Vó Maria" prize="Panetone" patternName="Uma linha" cardNo={12} tieSize={2} />)
    const s = screen.getByRole('status')
    expect(s).toHaveTextContent('Vó Maria')
    expect(s).toHaveTextContent('ganhou Panetone')
    expect(s).toHaveTextContent('Uma linha')
    expect(s).toHaveTextContent('Cartela nº 12')
    expect(s).toHaveTextContent('Empate: 2 cartelas')
  })
})
