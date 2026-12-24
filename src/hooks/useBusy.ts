import { useCallback, useRef, useState } from 'react'

/**
 * Estado "em andamento" de uma ação (botão no gerúndio e desabilitado
 * enquanto a RPC está em voo). Ignora cliques repetidos.
 */
export function useBusy<K extends string>() {
  const [busy, setBusy] = useState<K | null>(null)
  const lock = useRef(false)
  const run = useCallback(async (key: K, fn: () => Promise<unknown>, holdMs = 0) => {
    if (lock.current) return
    lock.current = true
    setBusy(key)
    try {
      await fn()
    } finally {
      const done = () => {
        lock.current = false
        setBusy(null)
      }
      if (holdMs > 0) setTimeout(done, holdMs)
      else done()
    }
  }, [])
  return { busy, run }
}
