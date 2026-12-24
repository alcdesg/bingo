import { StarIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { FREE_INDEX, FULL_MASK, LETTERS, bitCount, hasBit } from './letters'

export interface PatternEditorProps {
  /** Máscara de 25 bits (bit i = célula i, row-major). */
  value: number
  onChange: (mask: number) => void
  disabled?: boolean
  className?: string
}

/**
 * Editor de padrão personalizado: grade 5×5 de botões liga/desliga.
 * O centro aparece como LIVRE (sempre marcado na cartela), mas pode fazer
 * parte do padrão ou não.
 */
export function PatternEditor({ value, onChange, disabled = false, className }: PatternEditorProps) {
  const mask = value & FULL_MASK
  const count = bitCount(mask)

  return (
    <div data-slot="pattern-editor" className={cn('flex w-full max-w-xs flex-col gap-3', className)}>
      <div className="grid grid-cols-5 gap-1.5" aria-hidden="true">
        {LETTERS.map((l) => (
          <span key={l} className="text-center font-display text-sm font-black text-muted-foreground">
            {l}
          </span>
        ))}
      </div>
      <div role="group" aria-label="Casas do padrão personalizado" className="grid grid-cols-5 gap-1.5">
        {Array.from({ length: 25 }, (_, i) => {
          const on = hasBit(mask, i)
          const row = Math.floor(i / 5) + 1
          const free = i === FREE_INDEX
          return (
            <button
              key={i}
              type="button"
              disabled={disabled}
              aria-pressed={on}
              data-index={i}
              aria-label={`Linha ${row}, coluna ${LETTERS[i % 5]}${free ? ' (espaço livre)' : ''}`}
              onClick={() => onChange((mask ^ (1 << i)) & FULL_MASK)}
              className={cn(
                'relative flex aspect-square min-h-11 items-center justify-center rounded-lg border-2 transition-colors outline-none',
                'focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50',
                on
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-input bg-card text-muted-foreground hover:bg-accent',
              )}
            >
              {free ? (
                <span className="flex flex-col items-center leading-none" aria-hidden="true">
                  <StarIcon className={cn('size-4', on ? 'fill-white' : 'fill-gold text-warning')} />
                  <span className="mt-0.5 text-[0.5625rem] font-black">LIVRE</span>
                </span>
              ) : on ? (
                <span aria-hidden="true" className="size-3 rounded-full bg-white" />
              ) : null}
            </button>
          )
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p aria-live="polite" className={cn('text-sm font-bold', count === 0 ? 'text-destructive' : 'text-muted-foreground')}>
          {count === 0
            ? 'Selecione pelo menos 1 casa.'
            : `${count} ${count === 1 ? 'casa selecionada' : 'casas selecionadas'}`}
        </p>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" disabled={disabled || count === 0} onClick={() => onChange(0)}>
            Limpar
          </Button>
          <Button size="sm" variant="outline" disabled={disabled || mask === FULL_MASK} onClick={() => onChange(FULL_MASK)}>
            Marcar todas
          </Button>
        </div>
      </div>
    </div>
  )
}
