/**
 * Wrappers tipados de todas as RPCs (docs/architecture.md §4).
 * Toda chamada vai ao banco; nada é guardado em cache no navegador.
 */
import type {
  CreateRoomResult,
  DrawResult,
  JoinRoomResult,
  MarkCellResult,
  MyRoom,
  RoomConfig,
  RoomLookup,
  RoomMutationResult,
  RoomSnapshot,
  RotateViewerKeyResult,
  RpcErrorCode,
} from '@/types/contracts'
import { requireClient } from './supabase'

export type ApiErrorCode = RpcErrorCode | 'network' | 'unknown'

export const RPC_ERROR_CODES: readonly RpcErrorCode[] = [
  'not_authenticated',
  'room_not_found',
  'not_host',
  'not_member',
  'invalid_config',
  'invalid_name',
  'room_locked',
  'room_finished',
  'player_removed',
  'invalid_state',
  'stale_seq',
  'no_numbers_left',
  'invalid_key',
  'player_not_found',
  'limit_reached',
  'number_not_drawn',
]

export class RpcError extends Error {
  code: ApiErrorCode
  status: number | null
  constructor(code: ApiErrorCode, message?: string, status: number | null = null) {
    super(message ?? code)
    this.name = 'RpcError'
    this.code = code
    this.status = status
  }
}

export function isRpcError(err: unknown, code?: ApiErrorCode): err is RpcError {
  return err instanceof RpcError && (code === undefined || err.code === code)
}

export function errorCode(err: unknown): ApiErrorCode {
  return err instanceof RpcError ? err.code : 'unknown'
}

interface PostgrestLikeError {
  message?: string
  code?: string
}

/** Converte o erro do supabase-js (ou uma exceção) em `RpcError`. */
export function toRpcError(error: unknown, status: number | null = null): RpcError {
  if (error instanceof RpcError) return error
  if (error instanceof TypeError || (typeof DOMException !== 'undefined' && error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError'))) {
    return new RpcError('network', String(error.message), status)
  }
  const e = (error ?? {}) as PostgrestLikeError
  const message = (e.message ?? '').trim()
  if ((RPC_ERROR_CODES as readonly string[]).includes(message)) {
    return new RpcError(message as RpcErrorCode, message, status)
  }
  // Sem status HTTP = a requisição nem chegou ao servidor (rede, tempo esgotado).
  if (status === 0 || /^(TypeError|AbortError|FetchError|TimeoutError)\b/.test(message)) {
    return new RpcError('network', message, status)
  }
  if (status === 401 || /jwt/i.test(message)) return new RpcError('not_authenticated', message, status)
  return new RpcError('unknown', message || 'unknown', status)
}

const TIMEOUT_MS = 15_000

function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal) return AbortSignal.timeout(ms)
  const c = new AbortController()
  setTimeout(() => c.abort(), ms)
  return c.signal
}

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  let res: { data: unknown; error: unknown; status: number }
  try {
    res = await requireClient().rpc(fn, args).abortSignal(timeoutSignal(TIMEOUT_MS))
  } catch (err) {
    throw toRpcError(err, 0)
  }
  if (res.error) throw toRpcError(res.error, res.status)
  return res.data as T
}

export const api = {
  createRoom: (name: string, config: RoomConfig) =>
    call<CreateRoomResult>('create_room', { p_name: name, p_config: config }),
  updateRoomConfig: (roomId: string, config: RoomConfig) =>
    call<RoomMutationResult>('update_room_config', { p_room_id: roomId, p_config: config }),
  getRoomByCode: (code: string) => call<RoomLookup>('get_room_by_code', { p_code: code }),
  claimHost: (code: string, hostKey: string) =>
    call<{ room_id: string }>('claim_host', { p_code: code, p_host_key: hostKey }),
  joinAsViewer: (code: string, viewerKey: string) =>
    call<{ room_id: string }>('join_as_viewer', { p_code: code, p_viewer_key: viewerKey }),
  joinRoom: (code: string, name: string) => call<JoinRoomResult>('join_room', { p_code: code, p_name: name }),
  removePlayer: (roomId: string, playerId: string) =>
    call<{ room_id: string; player_id: string; version: number }>('remove_player', {
      p_room_id: roomId,
      p_player_id: playerId,
    }),
  startGame: (roomId: string) => call<RoomMutationResult>('start_game', { p_room_id: roomId }),
  drawNext: (roomId: string, requestId: string, expectedSeq: number) =>
    call<DrawResult>('draw_next', { p_room_id: roomId, p_request_id: requestId, p_expected_seq: expectedSeq }),
  pauseGame: (roomId: string) => call<RoomMutationResult>('pause_game', { p_room_id: roomId }),
  resumeGame: (roomId: string) => call<RoomMutationResult>('resume_game', { p_room_id: roomId }),
  finishGame: (roomId: string) => call<RoomMutationResult>('finish_game', { p_room_id: roomId }),
  /** Marcação manual: marca/desmarca uma casa no banco e devolve o `marked_mask` da cartela. */
  markCell: (cardId: string, index: number, marked: boolean) =>
    call<MarkCellResult>('mark_cell', { p_card_id: cardId, p_index: index, p_marked: marked }),
  getRoomState: (roomId: string) => call<RoomSnapshot>('get_room_state', { p_room_id: roomId }),
  myRooms: () => call<MyRoom[]>('my_rooms'),
  rotateViewerKey: (roomId: string) => call<RotateViewerKeyResult>('rotate_viewer_key', { p_room_id: roomId }),
}

export type Api = typeof api
