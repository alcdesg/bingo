import { describe, expect, it, vi } from 'vitest'
import { RpcError } from './api'
import { newRequestId, retryOnNetwork } from './retry'

const noSleep = () => Promise.resolve()

describe('retryOnNetwork', () => {
  it('retries network errors with the same call up to 3 times', async () => {
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new RpcError('network'))
      .mockRejectedValueOnce(new RpcError('network'))
      .mockResolvedValue('ok')
    await expect(retryOnNetwork(fn, { sleep: noSleep })).resolves.toBe('ok')
    expect(fn).toHaveBeenCalledTimes(3)
  })
  it('gives up after 3 retries', async () => {
    const fn = vi.fn(() => Promise.reject(new RpcError('network')))
    await expect(retryOnNetwork(fn, { sleep: noSleep })).rejects.toMatchObject({ code: 'network' })
    expect(fn).toHaveBeenCalledTimes(4)
  })
  it('does not retry server errors', async () => {
    const fn = vi.fn(() => Promise.reject(new RpcError('stale_seq')))
    await expect(retryOnNetwork(fn, { sleep: noSleep })).rejects.toMatchObject({ code: 'stale_seq' })
    expect(fn).toHaveBeenCalledTimes(1)
  })
  it('waits with backoff', async () => {
    const waits: number[] = []
    const fn = vi.fn(() => Promise.reject(new RpcError('network')))
    await retryOnNetwork(fn, { sleep: async (ms) => void waits.push(ms), delays: [10, 20, 40] }).catch(() => {})
    expect(waits).toEqual([10, 20, 40])
  })
})

describe('newRequestId', () => {
  it('returns a v4 uuid', () => {
    expect(newRequestId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})
