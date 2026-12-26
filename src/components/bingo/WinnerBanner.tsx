import { StarIcon, TrophyIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface WinnerBannerProps {
  playerName: string
  prize: string
  patternName: string
  cardNo?: number
  /** Nº de candidatos que completaram juntos (tie_size). >1 = empate. */
  tieSize?: number
  /** Tamanho grande para o modo TV. */
  size?: 'md' | 'lg'
  /** Comemoração do tema da sala (ex.: "Que presente!"). */
  cheer?: string
  className?: string
}

export function WinnerBanner({
  playerName,
  prize,
  patternName,
  cardNo,
  tieSize,
  size = 'md',
  cheer,
  className,
}: WinnerBannerProps) {
  const lg = size === 'lg'
  return (
    <div
      data-slot="winner-banner"
      role="status"
      aria-live="polite"
      className={cn(
        'animate-banner-in relative flex w-full flex-col items-center gap-1 overflow-hidden rounded-2xl border-2 border-gold bg-linear-to-b from-gold-soft to-card px-5 py-5 text-center shadow-md',
        lg && 'gap-3 rounded-3xl px-10 py-10',
        className,
      )}
    >
      <TrophyIcon aria-hidden="true" className={cn('text-warning', lg ? 'size-20' : 'size-10')} />
      <p className={cn('font-display font-black tracking-widest text-festive', lg ? 'text-6xl' : 'text-3xl')}>
        BINGO!
      </p>
      {cheer && (
        <p data-slot="winner-cheer" className={cn('font-display font-extrabold text-primary', lg ? 'text-3xl' : 'text-base')}>
          {cheer}
        </p>
      )}
      <p className={cn('font-display leading-tight font-black break-words text-foreground', lg ? 'text-7xl' : 'text-2xl')}>
        {playerName}
      </p>
      <p className={cn('font-bold text-foreground', lg ? 'text-4xl' : 'text-lg')}>
        {prize ? (
          <>
            ganhou <span className="text-primary">{prize}</span>
          </>
        ) : (
          'venceu esta etapa!'
        )}
      </p>
      <p className={cn('flex flex-wrap items-center justify-center gap-x-2 text-muted-foreground', lg ? 'text-2xl' : 'text-sm')}>
        <span className="inline-flex items-center gap-1">
          <StarIcon aria-hidden="true" className="size-[1em] fill-gold text-warning" />
          {patternName}
        </span>
        {cardNo != null && <span>· Cartela nº {cardNo}</span>}
      </p>
      {tieSize != null && tieSize > 1 && (
        <p className={cn('mt-1 rounded-full bg-gold px-3 py-0.5 font-bold text-gold-foreground', lg ? 'text-2xl' : 'text-xs')}>
          Empate: {tieSize} cartelas completaram no mesmo número
        </p>
      )}
    </div>
  )
}
