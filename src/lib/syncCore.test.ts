import { describe, expect, it, vi } from 'vitest'
import {
  acceptSnapshot,
  computeConnection,
  computeStale,
  createCoalescedFetcher,
  isNewerVersion,
  pickSnapshot,
} from './syncCore'

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('version guard', () => {
  it('accepts the first snapshot and equal/higher versions', () => {
    expect(acceptSnapshot(null, { version: 1 })).toBe(true)
    expect(acceptSnapshot({ version: 3 }, { version: 3 })).toBe(true)
    expect(acceptSnapshot({ version: 3 }, { version: 4 })).toBe(true)
  })
  it('never replaces with a lower version', () => {
    expect(acceptSnapshot({ version: 5 }, { version: 4 })).toBe(false)
    const cur = { version: 5, tag: 'cur' }
    expect(pickSnapshot(cur, { version: 2, tag: 'old' })).toBe(cur)
    expect(pickSnapshot(cur, { version: 6, tag: 'new' }).tag).toBe('new')
  })
  it('doorbell compares the announced version', () => {
    expect(isNewerVersion(null, 1)).toBe(true)
    expect(isNewerVersion(4, 4)).toBe(false)
    expect(isNewerVersion(4, 3)).toBe(false)
    expect(isNewerVersion(4, 5)).toBe(true)
    expect(isNewerVersion(4, '5')).toBe(true)
    expect(isNewerVersion(4, undefined)).toBe(true)
  })
})

describe('coalesced fetcher', () => {
  it('keeps at most one request in flight and one pending', async () => {
    const calls: ReturnType<typeof deferred<number>>[] = []
    const fetcher = vi.fn(() => {
      const d = deferred<number>()
      calls.push(d)
      return d.promise
    })
    const results: number[] = []
    const f = createCoalescedFetcher(fetcher, { onResult: (v) => results.push(v), onError: () => {} })

    const p1 = f.request()
    const p2 = f.request()
    const p3 = f.request()
    const p4 = f.request()
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(f.inFlight()).toBe(true)
    expect(f.hasPending()).toBe(true)
    expect(p3).toBe(p2)
    expect(p4).toBe(p2)

    calls[0].resolve(1)
    await p1
    await flush()
    expect(fetcher).toHaveBeenCalledTimes(2) // the single pending one
    expect(f.hasPending()).toBe(false)
    calls[1].resolve(2)
    await p2
    expect(results).toEqual([1, 2])
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(f.inFlight()).toBe(false)
  })

  it('reports errors and keeps working', async () => {
    let n = 0
    const errors: unknown[] = []
    const results: number[] = []
    const f = createCoalescedFetcher(
      async () => {
        n++
        if (n === 1) throw new Error('boom')
        return n
      },
      { onResult: (v) => results.push(v), onError: (e) => errors.push(e) },
    )
    await f.request()
    await f.request()
    expect(errors).toHaveLength(1)
    expect(results).toEqual([2])
  })

  it('ignores results after dispose', async () => {
    const d = deferred<number>()
    const onResult = vi.fn()
    const f = createCoalescedFetcher(() => d.promise, { onResult, onError: () => {} })
    const p = f.request()
    f.dispose()
    d.resolve(1)
    await p
    expect(onResult).not.toHaveBeenCalled()
  })

  it('works with fake timers (slow fetch + bursts of doorbells)', async () => {
    vi.useFakeTimers()
    try {
      let count = 0
      const f = createCoalescedFetcher(
        () =>
          new Promise<number>((res) => {
            count++
            setTimeout(() => res(count), 1000)
          }),
        { onResult: () => {}, onError: () => {} },
      )
      for (let i = 0; i < 10; i++) void f.request()
      await vi.advanceTimersByTimeAsync(500)
      for (let i = 0; i < 10; i++) void f.request()
      await vi.advanceTimersByTimeAsync(5000)
      expect(count).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('connection state', () => {
  it('maps inputs to connecting | live | reconnecting | offline', () => {
    expect(computeConnection({ online: false, channelStatus: 'SUBSCRIBED', lastFetchOk: true, everLive: true })).toBe('offline')
    expect(computeConnection({ online: true, channelStatus: null, lastFetchOk: null, everLive: false })).toBe('connecting')
    expect(computeConnection({ online: true, channelStatus: 'SUBSCRIBED', lastFetchOk: true, everLive: false })).toBe('live')
    expect(computeConnection({ online: true, channelStatus: 'CHANNEL_ERROR', lastFetchOk: true, everLive: true })).toBe('reconnecting')
    expect(computeConnection({ online: true, channelStatus: 'SUBSCRIBED', lastFetchOk: false, everLive: true })).toBe('reconnecting')
    expect(computeConnection({ online: true, channelStatus: 'CLOSED', lastFetchOk: false, everLive: true })).toBe('offline')
  })
  it('stale when offline or last fetch failed', () => {
    expect(computeStale(false, true)).toBe(true)
    expect(computeStale(true, false)).toBe(true)
    expect(computeStale(true, true)).toBe(false)
    expect(computeStale(true, null)).toBe(false)
  })
})

describe('mark patching (manual marking)', () => {
  const card = (id: string, marked_mask: number) => ({ id, card_no: 1, player_id: 'p', numbers: [], marked_mask })
  const base = () =>
    ({
      version: 7,
      my_cards: [card('a', 4096), card('b', 4096)],
      winner_cards: [card('a', 4096)],
    }) as unknown as import('@/types/contracts').RoomSnapshot

  it('patchCardMarks updates the card (mine and winner copy) without touching the version', async () => {
    const { patchCardMarks } = await import('./syncCore')
    const s = base()
    const out = patchCardMarks(s, 'a', 4096 | 1)
    expect(out.version).toBe(7)
    expect(out.my_cards[0].marked_mask).toBe(4097)
    expect(out.my_cards[1].marked_mask).toBe(4096)
    expect(out.winner_cards[0].marked_mask).toBe(4097)
    expect(s.my_cards[0].marked_mask).toBe(4096) // immutable
    expect(patchCardMarks(s, 'zzz', 1)).toBe(s)
  })

  it('keepNewerMarks keeps the confirmed marks over a snapshot read before them', async () => {
    const { keepNewerMarks, patchCardMarks } = await import('./syncCore')
    const current = patchCardMarks(base(), 'b', 4096 | 2)
    const stale = { ...base(), version: 7 }
    expect(keepNewerMarks(current, stale).my_cards[1].marked_mask).toBe(4098)
    expect(keepNewerMarks(null, stale)).toBe(stale)
  })
})
