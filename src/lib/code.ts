/** Códigos de sala: 6 caracteres de ABCDEFGHJKMNPQRSTUVWXYZ23456789. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{6}$`)

/** Maiúsculas, sem espaços nem hífens. */
export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[\s-]+/g, '')
}

export function isValidCode(code: string): boolean {
  return CODE_RE.test(code)
}

/** URL base do app (origem + base do Vite), ex.: https://x.github.io/bingo/ */
export function appBaseUrl(): string {
  return `${window.location.origin}${import.meta.env.BASE_URL}`
}

export function inviteLink(code: string): string {
  return `${appBaseUrl()}#/sala/${code}`
}

export function tvLink(code: string, viewerKey: string): string {
  return `${appBaseUrl()}#/sala/${code}/tv?k=${encodeURIComponent(viewerKey)}`
}

/** Agrupa a chave em blocos de 4 para leitura ("ab12-cd34-…"). */
export function groupKey(key: string): string {
  return key.match(/.{1,4}/g)?.join('-') ?? key
}

/** Aceita a chave colada com hífens/espaços. */
export function normalizeKey(raw: string): string {
  return raw.replace(/[\s-]+/g, '').toLowerCase()
}
