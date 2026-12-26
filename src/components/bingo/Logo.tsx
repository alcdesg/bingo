import { cn } from '@/lib/utils'

export interface LogoProps {
  size?: 'sm' | 'md' | 'lg'
  /** Mostrar o texto "Bingo" ao lado do ícone (padrão true). */
  showText?: boolean
  className?: string
}

const SIZES = {
  sm: { icon: 'size-8', text: 'text-lg' },
  md: { icon: 'size-11', text: 'text-2xl' },
  lg: { icon: 'size-20', text: 'text-4xl sm:text-5xl' },
} as const

/** Marca neutra: bola de bingo nas cores do tema da tela (primária + dourado). */
export function Logo({ size = 'md', showText = true, className }: LogoProps) {
  const s = SIZES[size]
  return (
    <span data-slot="logo" className={cn('inline-flex items-center gap-2', className)}>
      <svg viewBox="0 0 48 48" className={cn('shrink-0', s.icon)} aria-hidden="true" focusable="false">
        <circle cx="24" cy="24" r="22" fill="var(--primary)" />
        <circle cx="24" cy="24" r="22" fill="none" stroke="var(--gold)" strokeWidth="2.5" strokeDasharray="4 6.36" />
        <circle cx="24" cy="24" r="13.5" fill="#fff" />
        <text
          x="24"
          y="30"
          textAnchor="middle"
          fontSize="17"
          fontWeight="900"
          fontFamily="ui-rounded, system-ui, sans-serif"
          fill="var(--foreground)"
        >
          B
        </text>
        <path d="M9.5 16.5a16.5 16.5 0 0 1 7.5-7.5" stroke="#fff" strokeOpacity=".5" strokeWidth="3" strokeLinecap="round" fill="none" />
      </svg>
      {showText && (
        <span className={cn('font-display leading-none font-black tracking-tight text-primary', s.text)}>Bingo</span>
      )}
    </span>
  )
}
