import { MinusIcon, PlusIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function Stepper({
  value,
  min,
  max,
  onChange,
  label,
  disabled,
  id,
}: {
  value: number
  min: number
  max: number
  onChange: (v: number) => void
  label: string
  disabled?: boolean
  id?: string
}) {
  return (
    <div className="flex items-center gap-2" role="group" aria-label={label}>
      <Button
        variant="outline"
        size="icon"
        aria-label={`Diminuir ${label.toLowerCase()}`}
        disabled={disabled || value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
      >
        <MinusIcon aria-hidden="true" />
      </Button>
      <output id={id} aria-live="polite" className="w-8 text-center text-xl font-black tabular">
        {value}
      </output>
      <Button
        variant="outline"
        size="icon"
        aria-label={`Aumentar ${label.toLowerCase()}`}
        disabled={disabled || value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
      >
        <PlusIcon aria-hidden="true" />
      </Button>
    </div>
  )
}
