import type { ReactNode } from 'react'
import { RefreshCwIcon, TriangleAlertIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

export interface ErrorScreenProps {
  title: string
  message: ReactNode
  onRetry?: () => void
  retryLabel?: string
  /** Ação extra (ex.: link "Voltar ao início"). */
  action?: ReactNode
  icon?: ReactNode
  fullScreen?: boolean
  className?: string
}

export function ErrorScreen({
  title,
  message,
  onRetry,
  retryLabel = 'Tentar novamente',
  action,
  icon,
  fullScreen = true,
  className,
}: ErrorScreenProps) {
  return (
    <div
      data-slot="error-screen"
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center gap-4 p-6 text-center',
        fullScreen && 'min-h-svh',
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="flex size-16 items-center justify-center rounded-full bg-destructive/10 text-destructive [&_svg]:size-8"
      >
        {icon ?? <TriangleAlertIcon />}
      </div>
      <h1 className="font-display text-2xl font-black">{title}</h1>
      <div className="max-w-md text-base text-muted-foreground">{message}</div>
      <div className="mt-2 flex w-full max-w-xs flex-col gap-2">
        {onRetry && (
          <Button size="lg" onClick={onRetry}>
            <RefreshCwIcon aria-hidden="true" />
            {retryLabel}
          </Button>
        )}
        {action}
      </div>
    </div>
  )
}
