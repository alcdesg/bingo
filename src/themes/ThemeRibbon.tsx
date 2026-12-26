import { cn } from '@/lib/utils'

/** Faixa decorativa do tema atual (topo de cabeçalhos). Só decoração. */
export function ThemeRibbon({ className }: { className?: string }) {
  return <div aria-hidden="true" data-slot="theme-ribbon" className={cn('theme-ribbon w-full shrink-0', className)} />
}
