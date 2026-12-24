import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface EmptyStateProps {
  icon?: ReactNode
  title: string
  description?: ReactNode
  /** Botão/link de ação. */
  action?: ReactNode
  className?: string
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      data-slot="empty-state"
      className={cn(
        'flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-input px-6 py-8 text-center',
        className,
      )}
    >
      {icon && (
        <div aria-hidden="true" className="mb-1 text-muted-foreground [&_svg]:size-10">
          {icon}
        </div>
      )}
      <p className="font-display text-lg font-extrabold">{title}</p>
      {description && <div className="max-w-sm text-sm text-muted-foreground">{description}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}
