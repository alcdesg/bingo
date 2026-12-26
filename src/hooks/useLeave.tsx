import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import type { LeaveConfirm } from '@/lib/nav'
import { ConfirmDialog } from '@/pages/parts/ConfirmDialog'

/**
 * Sair de uma tela por um destino explícito, perguntando antes quando há algo
 * a perder (`confirm` != null). Também liga o aviso do navegador ao recarregar
 * ou fechar a aba enquanto houver algo a perder.
 */
export function useLeave(
  to: string,
  confirm: LeaveConfirm | null,
  opts: { replace?: boolean; onLeave?: () => void } = {},
): { leave: () => void; dialog: ReactNode } {
  const navigate = useNavigate()
  const [asking, setAsking] = useState(false)
  const { replace, onLeave } = opts
  useBeforeUnload(confirm !== null && confirm.destructive)

  const go = useCallback(() => {
    setAsking(false)
    if (onLeave) onLeave()
    else navigate(to, { replace })
  }, [navigate, to, replace, onLeave])

  const leave = useCallback(() => {
    if (confirm) setAsking(true)
    else go()
  }, [confirm, go])

  const dialog = confirm ? (
    <ConfirmDialog
      open={asking}
      onOpenChange={setAsking}
      title={confirm.title}
      description={confirm.description}
      confirmLabel={confirm.confirmLabel}
      cancelLabel={confirm.cancelLabel}
      destructive={confirm.destructive}
      onConfirm={go}
    />
  ) : null
  return { leave, dialog }
}

/** Aviso nativo do navegador ao recarregar/fechar a aba (o texto é do navegador). */
export function useBeforeUnload(active: boolean): void {
  useEffect(() => {
    if (!active) return
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [active])
}
