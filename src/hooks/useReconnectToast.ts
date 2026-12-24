import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import type { ConnectionState } from '@/types/contracts'

/** "Conectado de novo!" só se ficou sem conexão por mais de 5 s (docs/ux.md §6). */
export function useReconnectToast(connection: ConnectionState) {
  const downSince = useRef<number | null>(null)
  useEffect(() => {
    if (connection === 'offline' || connection === 'reconnecting') {
      downSince.current ??= Date.now()
    } else if (connection === 'live') {
      if (downSince.current !== null && Date.now() - downSince.current > 5000) toast.success('Conectado de novo!')
      downSince.current = null
    }
  }, [connection])
}
