import { LoaderCircleIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Logo } from './Logo'

export interface LoadingScreenProps {
  message?: string
  /** Ocupa a tela inteira (padrão true). */
  fullScreen?: boolean
  className?: string
}

export function LoadingScreen({ message = 'Carregando…', fullScreen = true, className }: LoadingScreenProps) {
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
    </div>
  )
}
