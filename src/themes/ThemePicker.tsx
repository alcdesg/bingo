import { CheckIcon } from 'lucide-react'
import type { ThemeKey } from '@/types/contracts'
import { LETTERS } from '@/components/bingo'
import { cn } from '@/lib/utils'
import { THEME_KEYS, THEMES } from './themes'

const COL_BG = ['bg-col-b', 'bg-col-i', 'bg-col-n', 'bg-col-g', 'bg-col-o'] as const

/**
 * Seletor de tema: um grupo de rádios nativos (setas do teclado trocam a
 * opção). Cada cartão é pintado com o próprio tema (`data-theme`) — é a
 * miniatura do visual.
 */
export function ThemePicker({
  value,
  onChange,
  disabled = false,
  name = 'room-theme',
}: {
  value: ThemeKey
  onChange: (theme: ThemeKey) => void
  disabled?: boolean
  name?: string
}) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" data-testid="theme-picker" disabled={disabled}>
      <legend className="mb-2 text-base font-bold">Tema</legend>
      <p className="-mt-1 text-sm text-muted-foreground">
        Cores, enfeites e mensagens da ocasião. Todos na sala (e a TV) veem o mesmo tema.
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {THEME_KEYS.map((k) => {
          const t = THEMES[k]
          const checked = value === k
          return (
            <label
              key={k}
              data-theme={k}
              data-theme-option={k}
              className={cn(
                'theme-surface group relative flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-xl border-2 text-foreground shadow-xs transition-[box-shadow,border-color]',
                'has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2',
                checked ? 'border-primary shadow-[0_0_0_2px_var(--primary)]' : 'border-border hover:border-input',
                disabled && 'cursor-not-allowed opacity-60',
              )}
            >
              <input
                type="radio"
                name={name}
                value={k}
                checked={checked}
                disabled={disabled}
                aria-label={t.label}
                aria-describedby={`${name}-${k}-desc`}
                onChange={() => onChange(k)}
                // Invisível, mas cobre o cartão inteiro (clicável e com foco do teclado).
                className="absolute inset-0 z-10 m-0 cursor-pointer appearance-none opacity-0 disabled:cursor-not-allowed"
              />
              <span className="theme-ribbon" aria-hidden="true" />
              {/* As bolinhas encolhem com o cartão (celular de 320 px); o nome nunca é cortado no meio. */}
              <span className="grid max-w-[7.5rem] grid-cols-5 gap-1 px-2.5 pt-2.5" aria-hidden="true">
                {LETTERS.map((l, i) => (
                  <span
                    key={l}
                    className={cn(
                      'flex aspect-square w-full max-w-5 items-center justify-center rounded-full text-[0.625rem] font-black text-white',
                      COL_BG[i],
                    )}
                  >
                    {l}
                  </span>
                ))}
              </span>
              <span className="flex min-w-0 flex-col gap-0.5 px-2.5 pt-1.5 pb-2.5">
                <span className="font-display text-base leading-tight font-extrabold">{t.label}</span>
                <span id={`${name}-${k}-desc`} className="text-xs leading-snug text-muted-foreground">
                  {t.description}
                </span>
                <span aria-hidden="true" className="mt-1.5 flex min-h-6 items-center gap-1">
                  <span className="h-2 flex-[3] rounded-full bg-primary" />
                  <span className="h-2 flex-[2] rounded-full bg-festive" />
                  <span className="h-2 flex-1 rounded-full bg-gold" />
                  {checked ? (
                    <span className="ml-1 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow">
                      <CheckIcon className="size-4" strokeWidth={3} />
                    </span>
                  ) : (
                    t.decor.emoji && <span className="ml-1 w-6 shrink-0 text-center text-base leading-none">{t.decor.emoji}</span>
                  )}
                </span>
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
