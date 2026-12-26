import { useEffect, useState, type ReactNode } from 'react'
import { LoaderCircleIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Logo } from './Logo'

export interface LoadingScreenProps {
  message?: string
  /** Ocupa a tela inteira (padrão true). */
  fullScreen?: boolean
  /** Saída para quando demora (ex.: "Voltar ao início"), mostrada depois de `escapeAfterMs`. */
  escape?: ReactNode
  escapeAfterMs?: number
  className?: string
}

export function LoadingScreen({
  message = 'Carregando…',
  fullScreen = true,
  escape,
  escapeAfterMs = 8000,
  className,
}: LoadingScreenProps) {
  const [slow, setSlow] = useState(false)
  const hasEscape = Boolean(escape)
  useEffect(() => {
    if (!hasEscape) return
    const t = setTimeout(() => setSlow(true), escapeAfterMs)
    return () => clearTimeout(t)
  }, [hasEscape, escapeAfterMs])
  return (
    <div
      data-slot="loading-screen"
      role="status"
      aria-live="polite"
      className={cn(
        'flex flex-col items-center justify-center gap-5 p-6 text-center',
        fullScreen && 'min-h-svh',
        className,
      )}
    >
      <Logo size="lg" showText={false} className="animate-pulse" />
      <p className="flex items-center gap-2 text-lg font-bold text-muted-foreground">
        <LoaderCircleIcon aria-hidden="true" className="size-5 animate-spin" />
        {message}
      </p>
      {slow && escape && (
        <div className="flex flex-col items-center gap-2" data-testid="loading-escape">
          <p className="text-sm text-muted-foreground">Está demorando mais que o normal.</p>
          {escape}
        </div>
      )}
    </div>
  )
}
