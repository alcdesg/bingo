import { useCallback, useEffect, useState } from 'react'
import type { RoomLookup } from '@/types/contracts'
import { api, RpcError, toRpcError } from '@/lib/api'

export interface RoomLookupState {
  lookup: RoomLookup | null
  error: RpcError | null
  loading: boolean
  reload(): void
}

/** `get_room_by_code` sempre direto no banco (sem cache). */
export function useRoomLookup(code: string): RoomLookupState {
  const [result, setResult] = useState<{ code: string; tick: number; lookup: RoomLookup | null; error: RpcError | null } | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let alive = true
    api.getRoomByCode(code).then(
      (lookup) => alive && setResult({ code, tick, lookup, error: null }),
      (err: unknown) => alive && setResult({ code, tick, lookup: null, error: toRpcError(err) }),
    )
    return () => {
      alive = false
    }
  }, [code, tick])

  const reload = useCallback(() => setTick((t) => t + 1), [])
  const current = result && result.code === code && result.tick === tick ? result : null
  return { lookup: current?.lookup ?? null, error: current?.error ?? null, loading: current === null, reload }
}
