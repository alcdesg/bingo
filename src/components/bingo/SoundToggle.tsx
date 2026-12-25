import { Volume2Icon, VolumeXIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useSoundControls } from '@/hooks/useSound'
import { cn } from '@/lib/utils'

/** Botão liga/desliga do som (estado só em memória). */
export function SoundToggle({ className, size = 'icon-sm' }: { className?: string; size?: 'icon' | 'icon-sm' }) {
  const { muted, status, toggle } = useSoundControls()
  if (status === 'unavailable') return null
  return (
    <Button
      type="button"
      variant="ghost"
      size={size}
      className={cn('shrink-0', className)}
      aria-label={muted ? 'Ligar som' : 'Desligar som'}
      data-testid="sound-toggle"
      onClick={toggle}
    >
      {muted ? <VolumeXIcon aria-hidden="true" /> : <Volume2Icon aria-hidden="true" />}
    </Button>
  )
}
