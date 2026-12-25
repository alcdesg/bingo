import type { PauseReason, RoomStatus, RpcErrorCode } from '@/types/contracts'

/** Rótulo do estado da sala/partida (usado no StatusPill). */
export function statusLabel(status: RoomStatus, pauseReason?: PauseReason): string {
  switch (status) {
    case 'lobby':
      return 'Aguardando início'
    case 'running':
      return 'Em andamento'
    case 'paused':
      return pauseReason === 'stage_won' ? 'Pausado — temos ganhador!' : 'Pausado'
    case 'finished':
      return 'Encerrado'
  }
}

/**
 * Microcopy dos códigos de erro das RPCs (docs/ux.md §9).
 * Mantido aqui para que tela e documentação usem o mesmo texto.
 */
export const RPC_ERROR_MESSAGES: Record<RpcErrorCode, string> = {
  not_authenticated: 'Não conseguimos identificar este aparelho. Recarregue a página e tente de novo.',
  room_not_found: 'Sala não encontrada. Confira o código ou peça um novo link ao organizador.',
  not_host: 'Só o organizador pode fazer isso.',
  not_member: 'Você ainda não entrou nesta sala. Entre com seu nome para participar.',
  invalid_config: 'Configuração inválida. Revise as etapas: cada uma precisa de padrão, prêmio e ao menos 1 ganhador.',
  invalid_name: 'Digite um nome de 1 a 30 caracteres.',
  room_locked: 'A partida já começou e esta sala não aceita novos jogadores.',
  room_finished: 'Esta partida já foi encerrada.',
  player_removed: 'Você foi removido desta sala pelo organizador.',
  invalid_state: 'Essa ação não está disponível agora. A tela foi atualizada.',
  stale_seq: 'Outro número acabou de ser sorteado. A tela foi atualizada; confira antes de sortear de novo.',
  no_numbers_left: 'Todos os 75 números já foram sorteados.',
  invalid_key: 'Chave inválida. Confira se copiou a chave completa.',
  player_not_found: 'Jogador não encontrado. Ele pode ter saído ou sido removido.',
  limit_reached: 'Limite atingido (muitas salas criadas ou sala lotada). Tente mais tarde.',
  number_not_drawn: 'Esse número ainda não saiu.',
}

export const GENERIC_ERROR_MESSAGE = 'Algo deu errado. Verifique sua internet e tente novamente.'

/** Mensagem em português para um código de erro (ou a genérica). */
export function rpcErrorMessage(code: string | null | undefined): string {
  return code && code in RPC_ERROR_MESSAGES
    ? RPC_ERROR_MESSAGES[code as RpcErrorCode]
    : GENERIC_ERROR_MESSAGE
}
