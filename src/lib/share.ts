import { toast } from 'sonner'

/** Copia texto; se não der, avisa para copiar manualmente. */
export async function copyText(text: string, okMessage: string, failMessage = 'Selecione e copie manualmente.') {
  try {
    if (!navigator.clipboard) throw new Error('no clipboard')
    await navigator.clipboard.writeText(text)
    toast.success(okMessage)
    return true
  } catch {
    toast(failMessage)
    return false
  }
}

export function canShare(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function'
}

/** Web Share API (celulares); falha silenciosa se o usuário cancelar. */
export async function shareLink(data: { title: string; text?: string; url?: string }) {
  try {
    await navigator.share(data)
  } catch {
    // cancelado
  }
}
