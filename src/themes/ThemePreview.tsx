import { ShuffleIcon } from 'lucide-react'
import type { ThemeKey } from '@/types/contracts'
import { BallDisplay, BingoCard, Logo } from '@/components/bingo'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { THEMES } from './themes'
import { ThemeRibbon } from './ThemeRibbon'

// Cartela de exemplo (colunas B I N G O, linha a linha; centro livre).
const COLS = [
  [3, 7, 11, 2, 14],
  [18, 22, 16, 29, 25],
  [33, 40, 0, 38, 44],
  [47, 52, 58, 49, 60],
  [63, 70, 66, 74, 61],
]
const NUMBERS = Array.from({ length: 25 }, (_, i) => COLS[i % 5][Math.floor(i / 5)])
const DRAWN: ReadonlySet<number> = new Set([7, 22, 40, 11, 58, 61, 25, 3])
const LAST = 52
const DRAWN_WITH_LAST: ReadonlySet<number> = new Set([...DRAWN, LAST])
// Linha 2 (índices 5..9) quase completa → "Falta 1!" + dica.
const HINT = 0b1111100000

/** Prévia ao vivo do tema escolhido (criação da sala). Só visual. */
export function ThemePreview({ theme, roomName }: { theme: ThemeKey; roomName: string }) {
  const t = THEMES[theme]
  return (
    <figure className="m-0 flex flex-col gap-1.5" data-testid="theme-preview" data-preview-theme={theme}>
      <figcaption className="text-sm font-bold text-muted-foreground">Prévia: tema {t.label}</figcaption>
      <div
        data-theme={theme}
        aria-hidden="true"
        className="theme-surface overflow-hidden rounded-2xl border-2 border-border text-foreground shadow-sm"
      >
        <ThemeRibbon />
        <div className="flex items-center gap-2 border-b bg-background/90 px-3 py-2">
          <Logo size="sm" showText={false} />
          <span className="min-w-0 flex-1 truncate font-display text-base font-extrabold">
            {roomName.trim() || t.texts.defaultRoomName}
          </span>
          {t.decor.emoji && <span className="text-lg">{t.decor.emoji}</span>}
        </div>
        <div className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 flex-col items-center gap-2 text-center">
            <p className="font-display text-lg leading-tight font-black">{t.texts.welcome('Juju')}</p>
            <BallDisplay number={LAST} size="md" />
            <span className={cn(buttonVariants({ size: 'sm' }), 'pointer-events-none')}>
              <ShuffleIcon /> Sortear próximo número
            </span>
            <span className="text-sm font-bold text-festive">{t.texts.cheer}</span>
          </div>
          <BingoCard
            numbers={NUMBERS}
            drawn={DRAWN_WITH_LAST}
            lastNumber={LAST}
            hintMask={HINT}
            missing={1}
            cardNo={7}
            size="sm"
            className="mx-auto shrink-0"
          />
        </div>
      </div>
    </figure>
  )
}
