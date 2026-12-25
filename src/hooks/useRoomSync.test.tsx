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

describe('useRoomSync: quick retry after a failed read', () => {
  it('a network failure on the first read is retried within ~1 s (no 20 s wait for the poll)', async () => {
    const fetchSnapshot = vi
      .fn<(id: string) => Promise<RoomSnapshot>>()
      .mockRejectedValueOnce(new RpcError('network'))
      .mockRejectedValueOnce(new RpcError('network'))
      .mockResolvedValue(snap(3))
    const t0 = Date.now()
    const { result } = renderHook(() => useRoomSync('r1', { fetchSnapshot, realtime: false }))
    await waitFor(() => expect(result.current.snapshot?.version).toBe(3), { timeout: 6_000 })
    const elapsed = Date.now() - t0
    expect(fetchSnapshot).toHaveBeenCalledTimes(3)
    expect(elapsed).toBeGreaterThanOrEqual(2_900) // 1 s + 2 s backoff
    expect(elapsed).toBeLessThan(5_500)
    expect(result.current.stale).toBe(false)
  }, 10_000)

  it('does not retry on its own after a fatal error', async () => {
    const fetchSnapshot = vi.fn<(id: string) => Promise<RoomSnapshot>>().mockRejectedValue(new RpcError('not_member'))
    const { result } = renderHook(() => useRoomSync('r1', { fetchSnapshot, realtime: false }))
    await waitFor(() => expect(result.current.fatal?.code).toBe('not_member'))
    await new Promise((r) => setTimeout(r, 1_500))
    expect(fetchSnapshot).toHaveBeenCalledTimes(1)
  })
})

describe('useRoomSync.applyMarkResult', () => {
  function cardSnap(version: number, mask: number): RoomSnapshot {
    return {
      version,
      room: { id: 'r1', last_draw_seq: 1, status: 'running' },
      my_cards: [{ id: 'c1', card_no: 1, player_id: 'p', numbers: [], marked_mask: mask }],
      winner_cards: [],
    } as unknown as RoomSnapshot
  }

  it('applies the DB mask without changing the version; refetches only when the version went up', async () => {
    const fetchSnapshot = vi.fn(async () => cardSnap(4, 4096))
    const { result } = renderHook(() => useRoomSync('r1', { fetchSnapshot, realtime: false }))
    await waitFor(() => expect(result.current.snapshot?.version).toBe(4))
    act(() => result.current.applyMarkResult({ card_id: 'c1', marked_mask: 4097, version: 4, new_winners: 0 }))
    expect(result.current.snapshot?.my_cards[0].marked_mask).toBe(4097)
    expect(result.current.snapshot?.version).toBe(4)
    expect(fetchSnapshot).toHaveBeenCalledTimes(1)

    fetchSnapshot.mockImplementation(async () => cardSnap(5, 4097 | 2))
    await act(async () => {
      result.current.applyMarkResult({ card_id: 'c1', marked_mask: 4097 | 2, version: 5, new_winners: 1 })
    })
    await waitFor(() => expect(result.current.snapshot?.version).toBe(5))
    expect(fetchSnapshot).toHaveBeenCalledTimes(2)
    expect(result.current.snapshot?.my_cards[0].marked_mask).toBe(4099)
  })

  it('a snapshot read before a confirmed mark does not undo it', async () => {
    let release: (s: RoomSnapshot) => void = () => {}
    const fetchSnapshot = vi
      .fn<(id: string) => Promise<RoomSnapshot>>()
      .mockResolvedValueOnce(cardSnap(4, 4096))
      .mockImplementationOnce(() => new Promise((r) => (release = r)))
    const { result } = renderHook(() => useRoomSync('r1', { fetchSnapshot, realtime: false }))
    await waitFor(() => expect(result.current.snapshot?.version).toBe(4))
    let pending: Promise<void> = Promise.resolve()
    act(() => {
      pending = result.current.refresh() // read starts (old mask in the DB at that moment)
    })
    act(() => result.current.applyMarkResult({ card_id: 'c1', marked_mask: 4097, version: 4, new_winners: 0 }))
    await act(async () => {
      release(cardSnap(4, 4096))
      await pending
    })
    expect(result.current.snapshot?.my_cards[0].marked_mask).toBe(4097)
  })
})
