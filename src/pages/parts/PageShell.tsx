import type { ReactNode } from 'react'
import { ArrowLeftIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Tela simples com "← Voltar" + título e barra de ação fixa embaixo. */
export function PageShell({
  title,
  back = '/',
  children,
  footer,
  className,
}: {
  title: string
  back?: string | null
  children: ReactNode
  footer?: ReactNode
  className?: string
}) {
  return (
    <div className="flex min-h-svh flex-col">
      <header className="sticky top-0 z-30 border-b bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center gap-2 px-2 py-2">
          {back !== null && (
            <Button asChild variant="ghost" size="icon" aria-label="Voltar">
              <Link to={back}>
                <ArrowLeftIcon aria-hidden="true" />
              </Link>
            </Button>
          )}
          <h1 className="font-display text-xl font-extrabold">{title}</h1>
        </div>
      </header>
      <main className={cn('mx-auto w-full max-w-2xl flex-1 px-4 py-4', className)}>{children}</main>
      {footer && (
        <div className="sticky bottom-0 z-30 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
          <div className="mx-auto flex max-w-2xl flex-col gap-2 px-4 py-3">{footer}</div>
        </div>
      )}
    </div>
  )
}
