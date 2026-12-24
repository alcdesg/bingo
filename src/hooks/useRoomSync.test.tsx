import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { RoomSnapshot } from '@/types/contracts'
import { RpcError } from '@/lib/api'
import { useRoomSync } from './useRoomSync'

function snap(version: number): RoomSnapshot {
  return { version, room: { id: 'r1', last_draw_seq: version } } as unknown as RoomSnapshot
}

describe('useRoomSync (injected fetcher, no realtime)', () => {
  it('loads, never goes back to a lower version, refetches after a mutation', async () => {
    const versions = [5, 3, 7]
    const fetchSnapshot = vi.fn(async () => snap(versions.shift() ?? 7))
    const { result } = renderHook(() => useRoomSync('r1', { fetchSnapshot, realtime: false }))
    await waitFor(() => expect(result.current.snapshot?.version).toBe(5))
    expect(result.current.connection).toBe('live')
    expect(result.current.stale).toBe(false)

    await act(() => result.current.refresh())
    expect(result.current.snapshot?.version).toBe(5) // v3 ignored

    const rpc = vi.fn(async () => 'ok')
    await act(async () => {
      await expect(result.current.mutate(rpc)).resolves.toBe('ok')
    })
    expect(result.current.snapshot?.version).toBe(7)
    expect(fetchSnapshot).toHaveBeenCalledTimes(3)
  })

  it('marks data stale on a network failure and fatal on player_removed', async () => {
    const fetchSnapshot = vi
      .fn<(id: string) => Promise<RoomSnapshot>>()
      .mockResolvedValueOnce(snap(1))
      .mockRejectedValueOnce(new RpcError('network'))
      .mockRejectedValueOnce(new RpcError('player_removed'))
    const { result } = renderHook(() => useRoomSync('r1', { fetchSnapshot, realtime: false }))
    await waitFor(() => expect(result.current.snapshot?.version).toBe(1))
    await act(() => result.current.refresh())
    expect(result.current.stale).toBe(true)
    expect(result.current.actionsDisabled).toBe(true)
    expect(result.current.snapshot?.version).toBe(1) // keeps showing, flagged stale
    expect(result.current.fatal).toBeNull()
    await act(() => result.current.refresh())
    expect(result.current.fatal?.code).toBe('player_removed')
  })
})
