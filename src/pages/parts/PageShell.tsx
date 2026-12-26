import type { ReactNode } from 'react'
import { HOME_TARGET } from '@/lib/nav'
import { cn } from '@/lib/utils'
import { ThemeRibbon } from '@/themes/ThemeRibbon'
import { BackButton } from './BackButton'

export interface BackSpec {
  label: string
  /** Destino direto (Link). */
  to?: string
  /** Ou: a tela decide (ex.: pedir confirmação antes de sair). */
  onClick?: () => void
}

/** Tela simples: cabeçalho com "‹ voltar" + título, conteúdo e barra de ação fixa embaixo. */
export function PageShell({
  title,
  back = HOME_TARGET,
  children,
  footer,
  className,
}: {
  title: string
  back?: BackSpec | null
  children: ReactNode
  footer?: ReactNode
  className?: string
}) {
  return (
    <div className="flex min-h-svh flex-col">
      <header className="sticky top-0 z-30 border-b bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur">
        <ThemeRibbon />
        <div className="mx-auto flex min-h-14 max-w-2xl items-center gap-1 px-3 py-1.5">
          {back && <BackButton label={back.label} to={back.to} onClick={back.onClick} />}
          <h1 className={'min-w-0 flex-1 pl-1 font-display text-xl leading-tight font-extrabold'}>
            {title}
          </h1>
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
