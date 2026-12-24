/**
 * Cliente Supabase único do app.
 *
 * Regra do dono do produto (docs/architecture.md §7.1): toda requisição vai
 * direto ao servidor (`cache: 'no-store'`); nada de estado de jogo guardado no
 * navegador. Só a sessão de autenticação (identidade do aparelho) é persistida
 * pelo próprio supabase-js.
 */
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

/** Mensagem de configuração ausente (null quando está tudo certo). */
export const configError: string | null =
  !url || !anonKey
    ? 'As variáveis VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY não foram definidas na publicação do app.'
    : null

const noStoreFetch: typeof fetch = (input, init) => fetch(input, { ...init, cache: 'no-store' })

export const supabase: SupabaseClient | null = configError
  ? null
  : createClient(url as string, anonKey as string, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
      global: { fetch: noStoreFetch },
    })

export function requireClient(): SupabaseClient {
  if (!supabase) throw new Error(configError ?? 'Supabase não configurado')
  return supabase
}

export type SessionErrorKind = 'disabled' | 'rate_limited' | 'network' | 'unknown'

export class SessionError extends Error {
  kind: SessionErrorKind
  constructor(kind: SessionErrorKind, message: string) {
    super(message)
    this.name = 'SessionError'
    this.kind = kind
  }
}

export const SESSION_ERROR_MESSAGES: Record<SessionErrorKind, string> = {
  disabled:
    'O acesso sem cadastro (login anônimo) está desligado no servidor. Avise o organizador: é preciso ativá-lo no painel do Supabase.',
  rate_limited:
    'Muitos aparelhos entraram ao mesmo tempo pela mesma internet. Espere um minuto e tente de novo.',
  network: 'Não foi possível falar com o servidor. Verifique sua internet e tente novamente.',
  unknown: 'Não conseguimos identificar este aparelho. Recarregue a página e tente de novo.',
}

interface AuthLikeError {
  message?: string
  status?: number
  code?: string
  name?: string
}

export function classifyAuthError(err: unknown): SessionErrorKind {
  const e = (err ?? {}) as AuthLikeError
  const msg = (e.message ?? '').toLowerCase()
  if (e.status === 429 || e.code === 'over_request_rate_limit' || msg.includes('rate limit')) return 'rate_limited'
  if (e.code === 'anonymous_provider_disabled' || msg.includes('anonymous sign-ins are disabled')) return 'disabled'
  if (e.status === 0 || e.name === 'AuthRetryableFetchError' || err instanceof TypeError || msg.includes('fetch'))
    return 'network'
  return 'unknown'
}

let currentUser: User | null = null
let pending: Promise<User> | null = null

/** Usuário da sessão atual (depois de `ensureSession`). */
export function currentUserId(): string | null {
  return currentUser?.id ?? null
}

async function establish(): Promise<User> {
  const client = requireClient()
  const { data } = await client.auth.getSession()
  let user = data.session?.user ?? null
  if (!user) {
    const res = await client.auth.signInAnonymously()
    if (res.error || !res.data.user) {
      const kind = classifyAuthError(res.error)
      throw new SessionError(kind, SESSION_ERROR_MESSAGES[kind])
    }
    user = res.data.user
  }
  currentUser = user
  // Canais privados do Realtime exigem o JWT atual.
  await client.realtime.setAuth()
  return user
}

/** Reaproveita a sessão anônima do aparelho ou cria uma nova (deduplicado). */
export function ensureSession(): Promise<User> {
  if (currentUser) return Promise.resolve(currentUser)
  if (!pending) {
    pending = establish().catch((err: unknown) => {
      pending = null
      if (err instanceof SessionError) throw err
      const kind = classifyAuthError(err)
      throw new SessionError(kind, SESSION_ERROR_MESSAGES[kind])
    })
  }
  return pending
}
