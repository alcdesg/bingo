import { ClockIcon, FlagIcon, PauseIcon, PlayIcon, TrophyIcon } from 'lucide-react'
import type { StatusPillProps } from '@/types/contracts'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { statusLabel } from './messages'

export function StatusPill({ status, pauseReason = null, className }: StatusPillProps) {
  const won = status === 'paused' && pauseReason === 'stage_won'
  const variant =
    status === 'running' ? 'success' : status === 'paused' ? (won ? 'gold' : 'warning') : status === 'finished' ? 'secondary' : 'outline'
  const Icon =
    status === 'lobby' ? ClockIcon : status === 'running' ? PlayIcon : status === 'finished' ? FlagIcon : won ? TrophyIcon : PauseIcon

  return (
    <Badge
      data-slot="status-pill"
      data-status={status}
      data-pause-reason={status === 'paused' ? (pauseReason ?? 'manual') : undefined}
      variant={variant}
      className={cn('h-8 px-3 text-sm', className)}
    >
      <Icon aria-hidden="true" />
      {statusLabel(status, pauseReason)}
    </Badge>
  )
}
