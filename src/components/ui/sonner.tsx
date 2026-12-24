import type { ComponentProps, CSSProperties } from 'react'
import { Toaster as Sonner } from 'sonner'

/**
 * Toaster global. Montar UMA vez na raiz do app (ex.: em App.tsx, ao lado do
 * roteador). Uso: `import { toast } from 'sonner'; toast.success('Copiado!')`.
 */
function Toaster(props: ComponentProps<typeof Sonner>) {
  return (
    <Sonner
      theme="light"
      position="top-center"
      richColors
      closeButton
      duration={4000}
      visibleToasts={3}
      offset={{ top: 'max(12px, env(safe-area-inset-top))' }}
      mobileOffset={{ top: 'max(12px, env(safe-area-inset-top))' }}
      toastOptions={{
        classNames: { toast: 'font-sans text-base', title: 'font-bold' },
      }}
      style={
        {
          '--normal-bg': 'var(--popover)',
          '--normal-text': 'var(--popover-foreground)',
          '--normal-border': 'var(--border)',
          '--border-radius': 'var(--radius)',
        } as CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
