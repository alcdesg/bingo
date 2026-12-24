import { isRpcError } from './api'

export interface RetryOptions {
  /** Tentativas extras depois da primeira (padrão 3). */
  retries?: number
  /** Espera antes de cada nova tentativa, em ms. */
  delays?: readonly number[]
  sleep?: (ms: number) => Promise<void>
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/**
 * Repete `fn` só em falha de rede (`code === 'network'`). Usado no sorteio:
 * a mesma chamada (mesmo `request_id` e `p_expected_seq`) é idempotente no
 * servidor, então repetir nunca sorteia duas vezes.
 */
export async function retryOnNetwork<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const retries = opts.retries ?? 3
  const delays = opts.delays ?? [600, 1500, 3000]
  const sleep = opts.sleep ?? defaultSleep
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn()
    } catch (err) {
      if (!isRpcError(err, 'network') || attempt >= retries) throw err
      await sleep(delays[Math.min(attempt, delays.length - 1)] ?? 1000)
    }
  }
}

/** UUID v4 (crypto.randomUUID só existe em contexto seguro). */
export function newRequestId(): string {
  const c = globalThis.crypto
  if (typeof c?.randomUUID === 'function') return c.randomUUID()
  const b = new Uint8Array(16)
  c.getRandomValues(b)
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
