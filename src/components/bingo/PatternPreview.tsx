import { useEffect, useState } from 'react'
import { StarIcon } from 'lucide-react'
import type { PatternPreviewProps } from '@/types/contracts'
import { cn } from '@/lib/utils'
import { FREE_INDEX, hasBit } from './letters'
import { useReducedMotion } from './useReducedMotion'

const SIZES = {
  xs: { grid: 'gap-px p-0.5 rounded-sm', cell: 'size-1.5 rounded-[1px]', star: null, caption: 'text-[0.625rem]' },
  sm: { grid: 'gap-0.5 p-1 rounded-md', cell: 'size-3 rounded-[2px]', star: 'size-2', caption: 'text-xs' },
  md: { grid: 'gap-1 p-1.5 rounded-lg', cell: 'size-6 rounded-sm', star: 'size-4', caption: 'text-sm' },
} as const

const CYCLE_MS = 1200

/** Miniatura 5×5 de um padrão; alterna entre as alternativas quando há várias. */
export function PatternPreview({ masks, animate, size = 'sm', className, label }: PatternPreviewProps) {
  const s = SIZES[size]
  const reduced = useReducedMotion()
  const shouldAnimate = (animate ?? masks.length > 1) && masks.length > 1 && !reduced
  const [idx, setIdx] = useState(0)

  useEffect(() => {
    if (!shouldAnimate) return
    const t = setInterval(() => setIdx((i) => (i + 1) % masks.length), CYCLE_MS)
    return () => clearInterval(t)
  }, [shouldAnimate, masks.length])

  const current = masks.length ? masks[(shouldAnimate ? idx : 0) % masks.length] : 0
  const name = label ?? 'Padrão'
  const aria = masks.length > 1 ? `${name} (${masks.length} variações)` : name

  return (
    <figure
      data-slot="pattern-preview"
      data-size={size}
      className={cn('inline-flex flex-col items-center gap-1', className)}
    >
      <div
        role="img"
        aria-label={aria}
        data-mask={current}
        className={cn('grid grid-cols-5 border border-border bg-card', s.grid)}
      >
        {Array.from({ length: 25 }, (_, i) => {
          const on = hasBit(current, i)
          return (
            <span
              key={i}
              data-slot="pattern-cell"
              data-index={i}
              data-on={on || undefined}
              className={cn(
                'flex items-center justify-center transition-colors',
                s.cell,
                on ? 'bg-primary' : 'bg-muted',
              )}
            >
              {i === FREE_INDEX && s.star && (
                <StarIcon
                  aria-hidden="true"
                  className={cn(s.star, on ? 'fill-white text-white' : 'fill-gold text-warning')}
                />
              )}
            </span>
          )
        })}
      </div>
      {label && (
        <figcaption aria-hidden="true" className={cn('text-center leading-tight font-bold text-muted-foreground', s.caption)}>
          {label}
        </figcaption>
      )}
    </figure>
  )
}
