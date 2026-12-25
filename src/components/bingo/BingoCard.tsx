import { CheckIcon, StarIcon } from 'lucide-react'
import type { BingoCardProps } from '@/types/contracts'
import { cn } from '@/lib/utils'
import { COLUMN_BG, FREE_INDEX, LETTERS, hasBit } from './letters'

const SIZES = {
  sm: {
    root: 'max-w-[13rem] gap-1 p-1.5 rounded-xl',
    head: 'text-xs',
    grid: 'gap-0.5',
    letter: 'text-xs h-5 rounded-sm',
    cell: 'text-sm rounded-sm',
    stamp: 'inset-[8%]',
    icon: 'size-2.5',
    free: 'text-[0.5rem]',
    freeStar: 'size-3',
    last: 'border-[3px]',
    showLastLabel: false,
  },
  md: {
    root: 'max-w-sm gap-2 p-2 rounded-2xl',
    head: 'text-sm',
    grid: 'gap-1',
    letter: 'text-xl h-9 rounded-md',
    cell: 'text-[1.375rem] sm:text-2xl rounded-md',
    stamp: 'inset-[7%]',
    icon: 'size-3.5',
    free: 'text-[0.625rem]',
    freeStar: 'size-5',
    last: 'border-4',
    showLastLabel: true,
  },
  lg: {
    root: 'max-w-xl gap-3 p-3 rounded-3xl',
    head: 'text-lg',
    grid: 'gap-1.5',
    letter: 'text-2xl h-10 sm:text-4xl sm:h-14 rounded-lg',
    cell: 'text-2xl sm:text-4xl lg:text-5xl rounded-lg',
    stamp: 'inset-[7%]',
    icon: 'size-3.5 sm:size-5',
    free: 'text-sm',
    freeStar: 'size-8',
    last: 'border-[6px]',
    showLastLabel: true,
  },
} as const

function missingText(missing: number): string {
  if (missing <= 0) return 'Completa!'
  if (missing === 1) return 'Falta 1!'
  return `Faltam ${missing}`
}

/**
 * Extensões da cartela para a marcação manual (docs/architecture.md §12).
 * Ficam aqui (e não em contracts.ts) porque só a tela do jogador e as
 * cartelas vencedoras usam.
 */
export interface BingoCardManualProps {
  /**
   * Marcação manual: casas carimbadas = estes bits (as que o jogador marcou no
   * banco), no lugar das sorteadas. `undefined` = modo automático.
   */
  markedMask?: number
  /** Torna as casas tocáveis. Recebe o índice (0..24) e o novo estado pedido. */
  onCellToggle?: (index: number, marked: boolean) => void
  /** Casas aguardando a resposta do banco (bits). Toques nelas são ignorados. */
  pendingMask?: number
  /** Toques desligados (ex.: sem conexão). */
  interactionDisabled?: boolean
}

function cellLabel(opts: {
  letter: string
  n: number
  manual: boolean
  stamped: boolean
  pending: boolean
  isLast: boolean
  isHint: boolean
  isWinning: boolean
}): string {
  const state = opts.manual ? (opts.stamped ? 'marcado' : 'não marcado') : opts.stamped ? 'sorteado' : 'não sorteado'
  const parts = [`${opts.letter} ${opts.n}`, state]
  if (opts.pending) parts.push('aguardando confirmação')
  if (opts.isLast) parts.push('último número')
  if (opts.isWinning) parts.push('padrão vencedor')
  else if (opts.isHint && !opts.stamped) parts.push('falta para o padrão')
  return parts.join(', ')
}

/**
 * Cartela 5×5. Marcações nunca dependem só de cor:
 * sorteado = carimbo circular + ✓; último = anel dourado + "último";
 * dica = contorno tracejado; vencedor = fundo dourado + ★.
 *
 * Marcação manual (`markedMask` definido): o carimbo mostra as casas que o
 * jogador marcou, sem anel de "último" (o jogador procura o número). Com
 * `onCellToggle`, cada casa vira um botão (aria-pressed); a casa só muda
 * quando o banco confirma — até lá fica "aguardando" (`pendingMask`).
 */
export function BingoCard({
  numbers,
  drawn,
  lastNumber = null,
  hintMask = 0,
  winningMask = 0,
  cardNo,
  missing = null,
  size = 'md',
  className,
  markedMask,
  onCellToggle,
  pendingMask = 0,
  interactionDisabled = false,
}: BingoCardProps & BingoCardManualProps) {
  const s = SIZES[size]
  const manual = markedMask !== undefined
  const interactive = manual && onCellToggle !== undefined
  const title = cardNo != null ? `Cartela nº ${cardNo}` : 'Cartela'
  const hasMissing = missing != null

  return (
    <section
      data-slot="bingo-card"
      data-size={size}
      data-mode={manual ? 'manual' : 'auto'}
      data-interactive={interactive || undefined}
      aria-label={title}
      className={cn(
        'flex w-full flex-col border-2 border-border bg-card shadow-sm',
        s.root,
        winningMask ? 'border-gold shadow-[0_0_0_3px_var(--gold-soft)]' : null,
        className,
      )}
    >
      {(cardNo != null || hasMissing) && (
        <div className={cn('flex min-h-6 items-center justify-between gap-2 px-1', s.head)}>
          <span className="font-bold text-muted-foreground">{title}</span>
          {hasMissing && (
            <span
              data-slot="bingo-card-missing"
              aria-live="polite"
              data-missing={missing}
              className={cn(
                'rounded-full px-2.5 py-0.5 font-extrabold tabular',
                missing <= 0 && 'bg-gold text-gold-foreground',
                missing === 1 && 'bg-festive text-festive-foreground text-[1.15em] animate-pulse',
                missing > 1 && 'bg-muted text-foreground',
              )}
            >
              {missingText(missing)}
            </span>
          )}
        </div>
      )}

      <div role="table" aria-label={title} className={cn('flex flex-col', s.grid)}>
        <div role="row" className={cn('grid grid-cols-5', s.grid)}>
          {LETTERS.map((l, c) => (
            <div
              key={l}
              role="columnheader"
              className={cn(
                'flex items-center justify-center font-display font-black text-white',
                COLUMN_BG[c],
                s.letter,
              )}
            >
              {l}
            </div>
          ))}
        </div>

        {[0, 1, 2, 3, 4].map((r) => (
          <div key={r} role="row" className={cn('grid grid-cols-5', s.grid)}>
            {[0, 1, 2, 3, 4].map((c) => {
              const i = r * 5 + c
              const n = numbers[i] ?? 0
              const isFree = i === FREE_INDEX || n === 0
              const isDrawn = !isFree && drawn.has(n)
              const isMarked = !isFree && manual && hasBit(markedMask, i)
              const stamped = manual ? isMarked : isDrawn
              const isPending = !isFree && interactive && hasBit(pendingMask, i)
              const isLast = !manual && !isFree && lastNumber != null && n === lastNumber
              const isHint = hasBit(hintMask, i)
              const isWinning = hasBit(winningMask, i)
              const label = isFree
                ? `Espaço livre, marcado${isWinning ? ', padrão vencedor' : ''}`
                : cellLabel({ letter: LETTERS[c], n, manual, stamped, pending: isPending, isLast, isHint, isWinning })
              const asButton = interactive && !isFree

              const content = isFree ? (
                <span aria-hidden="true" className="flex flex-col items-center leading-none">
                  <StarIcon
                    className={cn(
                      s.freeStar,
                      isWinning ? 'fill-gold-foreground text-gold-foreground' : 'fill-gold text-warning',
                    )}
                  />
                  <span
                    className={cn(
                      'mt-0.5 font-black tracking-wide',
                      s.free,
                      isWinning ? 'text-gold-foreground' : 'text-warning',
                    )}
                  >
                    LIVRE
                  </span>
                </span>
              ) : (
                <>
                  {stamped && (
                    <span
                      aria-hidden="true"
                      data-slot="stamp"
                      className={cn('absolute rounded-full shadow-inner animate-stamp', COLUMN_BG[c], s.stamp)}
                    />
                  )}
                  {isPending && (
                    <span
                      aria-hidden="true"
                      data-slot="pending"
                      className={cn(
                        'absolute rounded-full border-4 border-dashed border-primary opacity-80 motion-safe:animate-spin [animation-duration:2.4s]',
                        s.stamp,
                      )}
                    />
                  )}
                  <span aria-hidden="true" className={cn('relative', stamped ? 'text-white' : 'text-foreground')}>
                    {n}
                  </span>
                  {stamped && (
                    <CheckIcon
                      aria-hidden="true"
                      strokeWidth={4}
                      className={cn('absolute top-0.5 right-0.5 rounded-full bg-white p-px text-foreground', s.icon)}
                    />
                  )}
                  {isWinning && (
                    <StarIcon
                      aria-hidden="true"
                      className={cn('absolute top-0.5 left-0.5 fill-gold-foreground text-gold-foreground', s.icon)}
                    />
                  )}
                  {isLast && (
                    <span
                      aria-hidden="true"
                      data-slot="last-ring"
                      className={cn(
                        'pointer-events-none absolute -inset-1 rounded-[inherit] border-gold animate-last-pulse',
                        s.last,
                      )}
                    />
                  )}
                  {isLast && s.showLastLabel && (
                    <span
                      aria-hidden="true"
                      className="absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-gold px-1.5 text-[0.625rem] leading-4 font-black tracking-wide text-gold-foreground uppercase shadow"
                    >
                      último
                    </span>
                  )}
                </>
              )

              return (
                <div
                  key={i}
                  role="cell"
                  aria-label={asButton ? undefined : label}
                  data-index={i}
                  data-number={isFree ? 0 : n}
                  data-state={isFree ? 'free' : manual ? (isMarked ? 'marked' : 'open') : isDrawn ? 'drawn' : 'open'}
                  data-drawn={manual && isDrawn ? true : undefined}
                  data-pending={isPending || undefined}
                  data-last={isLast || undefined}
                  data-hint={isHint || undefined}
                  data-winning={isWinning || undefined}
                  className={cn(
                    'relative flex aspect-square items-center justify-center overflow-visible border border-border font-display font-extrabold tabular select-none',
                    s.cell,
                    isWinning ? 'bg-gold border-gold' : isFree ? 'bg-gold-soft' : 'bg-card',
                    isHint && 'outline-2 outline-dashed -outline-offset-4 outline-primary',
                    isLast && 'z-10',
                  )}
                >
                  {asButton ? (
                    <button
                      type="button"
                      aria-label={label}
                      aria-pressed={isMarked}
                      aria-disabled={isPending || undefined}
                      disabled={interactionDisabled}
                      data-slot="cell-button"
                      onClick={() => {
                        if (isPending || interactionDisabled) return
                        onCellToggle?.(i, !isMarked)
                      }}
                      className={cn(
                        'absolute inset-0 flex cursor-pointer touch-manipulation items-center justify-center rounded-[inherit] outline-none select-none',
                        'focus-visible:z-20 focus-visible:ring-[3px] focus-visible:ring-ring',
                        'active:scale-95 transition-transform disabled:cursor-not-allowed disabled:opacity-60',
                        isPending && 'cursor-progress',
                      )}
                    >
                      {content}
                    </button>
                  ) : (
                    content
                  )}
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </section>
  )
}
