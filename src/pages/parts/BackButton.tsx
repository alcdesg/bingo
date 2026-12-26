import { ChevronLeftIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * "‹ Início" / "‹ Painel" / "‹ Sair da sala": voltar dentro do app, com destino
 * explícito (docs/ux.md §12). Com `onClick` a tela decide (ex.: confirmar antes).
 */
export function BackButton({
  label,
  to,
  onClick,
  className,
}: {
  label: string
  to?: string
  onClick?: () => void
  className?: string
}) {
  const cls = cn('-ml-1 shrink-0 gap-1 px-2 text-base', className)
  const content = (
    <>
      <ChevronLeftIcon aria-hidden="true" className="size-6" />
      {label}
    </>
  )
  if (onClick || !to) {
    return (
      <Button variant="ghost" className={cls} onClick={onClick} data-testid="back-button">
        {content}
      </Button>
    )
  }
  return (
    <Button asChild variant="ghost" className={cls}>
      <Link to={to} data-testid="back-button">
        {content}
      </Link>
    </Button>
  )
}
