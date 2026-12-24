import { cn } from '@/lib/utils'

export interface LogoProps {
  size?: 'sm' | 'md' | 'lg'
  /** Mostrar o texto "Bingo de Natal" ao lado do ícone (padrão true). */
  showText?: boolean
  className?: string
}

const SIZES = {
  sm: { icon: 'size-8', text: 'text-lg' },
  md: { icon: 'size-11', text: 'text-2xl' },
  lg: { icon: 'size-20', text: 'text-4xl sm:text-5xl' },
} as const

/** Marca: bola de bingo-enfeite com raminho de azevinho. */
export function Logo({ size = 'md', showText = true, className }: LogoProps) {
  const s = SIZES[size]
  return (
    <span data-slot="logo" className={cn('inline-flex items-center gap-2', className)}>
      <svg viewBox="0 0 48 48" className={cn('shrink-0', s.icon)} aria-hidden="true" focusable="false">
        <rect x="20" y="1.5" width="8" height="6" rx="1.5" fill="var(--gold)" />
        <circle cx="24" cy="27" r="19" fill="var(--festive)" />
        <circle cx="24" cy="27" r="11.5" fill="#fff" />
        <text
          x="24"
          y="32"
          textAnchor="middle"
          fontSize="14"
          fontWeight="900"
          fontFamily="ui-rounded, system-ui, sans-serif"
          fill="var(--foreground)"
        >
          B
        </text>
        <path d="M30 9c4-3 9-2 11 1-4 0-6 2-7 5-1-3-2-5-4-6z" fill="var(--primary)" />
        <path d="M18 9c-4-3-9-2-11 1 4 0 6 2 7 5 1-3 2-5 4-6z" fill="var(--primary)" />
        <circle cx="24" cy="9.5" r="2.6" fill="var(--festive)" stroke="#fff" strokeWidth="1" />
        <path d="M11 20a15 15 0 0 1 6-6" stroke="#fff" strokeOpacity=".45" strokeWidth="2.5" strokeLinecap="round" fill="none" />
      </svg>
      {showText && (
        <span className={cn('font-display leading-none font-black tracking-tight text-primary', s.text)}>
          Bingo <span className="text-festive">de Natal</span>
        </span>
      )}
    </span>
  )
}
