/**
 * Credenciais do organizador guardadas SÓ no aparelho do organizador
 * (exceção permitida pela regra do dono do produto, architecture §7.1).
 * Não é estado de jogo: são chaves para recuperar o acesso / abrir a TV.
 */
const HOST_PREFIX = 'bingo:host-key:'
const VIEWER_PREFIX = 'bingo:viewer-key:'

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // armazenamento indisponível (modo privado): a chave continua só na tela
  }
}

export function getHostKey(code: string): string | null {
  return safeGet(HOST_PREFIX + code)
}
export function setHostKey(code: string, key: string): void {
  safeSet(HOST_PREFIX + code, key)
}
export function getViewerKey(code: string): string | null {
  return safeGet(VIEWER_PREFIX + code)
}
export function setViewerKey(code: string, key: string): void {
  safeSet(VIEWER_PREFIX + code, key)
}
