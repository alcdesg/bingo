/**
 * Contracts between backend (Supabase RPCs), engine, frontend and UI.
 * Owned by the Tech Lead. See docs/architecture.md.
 */

// ---------- Domain enums ----------
export type RoomStatus = 'lobby' | 'running' | 'paused' | 'finished'
export type PauseReason = 'manual' | 'stage_won' | null
export type StageStatus = 'pending' | 'active' | 'completed'
export type TieRule = 'all' | 'random'
export type PlayerStatus = 'active' | 'removed'
export type WinnerSelection = 'auto' | 'tie_random'
export type RoomRole = 'host' | 'player' | 'viewer'

export type PatternKey =
  | 'line_h'
  | 'two_lines_h'
  | 'line_v'
  | 'line_any'
  | 'four_corners'
  | 'diag_main'
  | 'diag_anti'
  | 'letter_x'
  | 'letter_t'
  | 'letter_l'
  | 'full'
  | 'custom'

/** Error codes raised by RPCs (message of the Postgres exception). */
export type RpcErrorCode =
  | 'not_authenticated'
  | 'room_not_found'
  | 'not_host'
  | 'not_member'
  | 'invalid_config'
  | 'invalid_name'
  | 'room_locked'
  | 'room_finished'
  | 'player_removed'
  | 'invalid_state'
  | 'stale_seq'
  | 'no_numbers_left'
  | 'invalid_key'
  | 'player_not_found'
  | 'limit_reached'
  | 'number_not_drawn'

// ---------- RPC inputs ----------
/** Room theme (look & feel + occasion texts). Stored in rooms.theme; default 'classico' (neutral). */
export type ThemeKey =
  | 'classico'
  | 'natal'
  | 'ano_novo'
  | 'pascoa'
  | 'festa_junina'
  | 'verao'
  | 'inverno'
  | 'aniversario'

export interface StageConfig {
  pattern_key: PatternKey
  /** Empty string → catalog default name. */
  pattern_name: string
  /** Only for pattern_key === 'custom'. 25-bit mask, bit i = cell index i. */
  custom_mask: number | null
  prize: string
  winners_quota: number
  allow_repeat_winner: boolean
  tie_rule: TieRule
}

export interface RoomConfig {
  cards_per_player: number // 1..6
  allow_late_join: boolean
  auto_pause_on_win: boolean
  /** true → each player taps the drawn numbers on their card; only marked cells count to win. */
  manual_marking: boolean
  /** Optional on the server (missing → 'classico'); always sent by this client. */
  theme: ThemeKey
  stages: StageConfig[] // 1..20
}

// ---------- RPC outputs ----------
export interface CreateRoomResult {
  room_id: string
  code: string
  host_key: string
  viewer_key: string
}

export interface RoomLookup {
  room_id: string
  code: string
  name: string
  status: RoomStatus
  theme: ThemeKey
  accepting_players: boolean
  is_host: boolean
  is_player: boolean
  is_viewer: boolean
}

export interface JoinRoomResult {
  room_id: string
  player_id: string
}

export interface DrawResult {
  seq: number
  number: number
  drawn_at: string
  replay: boolean
  new_winners: number
  room_status: RoomStatus
}

export interface RotateViewerKeyResult {
  room_id: string
  viewer_key: string
}

/** Return of update_room_config, start_game, pause_game, finish_game (resume_game adds new_winners). */
/** mark_cell(p_card_id, p_index, p_marked). `version` changes only if a winner/stage/status changed. */
export interface MarkCellResult {
  card_id: string
  /** 25-bit mask of the cells the player marked (bit 12 free always set). DB state. */
  marked_mask: number
  version: number
  new_winners: number
}

export interface RoomMutationResult {
  room_id: string
  status: RoomStatus
  version: number
  new_winners?: number
}

export interface MyRoom {
  room_id: string
  code: string
  name: string
  status: RoomStatus
  role: RoomRole
  created_at: string
}

// ---------- Snapshot (get_room_state) ----------
export interface SnapshotRoom {
  id: string
  code: string
  name: string
  status: RoomStatus
  pause_reason: PauseReason
  version: number
  cards_per_player: number
  allow_late_join: boolean
  auto_pause_on_win: boolean
  manual_marking: boolean
  theme: ThemeKey
  current_stage_id: string | null
  last_draw_seq: number
  last_draw_number: number | null
  created_at: string
  started_at: string | null
  finished_at: string | null
}

export interface SnapshotStage {
  id: string
  position: number
  pattern_key: PatternKey
  pattern_name: string
  masks: number[]
  prize: string
  winners_quota: number
  allow_repeat_winner: boolean
  tie_rule: TieRule
  status: StageStatus
  activated_at: string | null
  completed_at: string | null
}

export interface SnapshotDraw {
  seq: number
  number: number
  drawn_at: string
}

export interface SnapshotPlayer {
  id: string
  name: string
  status: PlayerStatus
  card_count: number
  joined_at: string
}

export interface SnapshotCard {
  id: string
  card_no: number
  player_id: string
  /** 25 numbers row-major, index 12 = 0 (free). */
  numbers: number[]
  /** Cells marked by the player (manual marking; bit 12 always set). Ignored in automatic mode. */
  marked_mask: number
}

export interface SnapshotWinner {
  id: string
  stage_id: string
  player_id: string
  player_name: string
  card_id: string
  card_no: number
  draw_seq: number
  tie_size: number
  selection: WinnerSelection
  created_at: string
}

export interface RoomSnapshot {
  version: number
  server_time: string
  room: SnapshotRoom
  me: {
    user_id: string
    role: RoomRole
    is_host: boolean
    player_id: string | null
  }
  stages: SnapshotStage[] // ordered by position
  draws: SnapshotDraw[] // ordered by seq ascending
  players: SnapshotPlayer[] // only status 'active' for non-hosts; host sees all
  winners: SnapshotWinner[] // ordered by created_at, then player_name
  my_cards: SnapshotCard[] // the caller's cards (empty for host/viewer unless also player)
  winner_cards: SnapshotCard[] // cards that won any stage (visible to all members)
  total_cards: number
}

// ---------- Presentational component contracts (UX ↔ Frontend) ----------
export type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline'

export interface BingoCardProps {
  numbers: number[]
  /** Set of drawn numbers. */
  drawn: ReadonlySet<number>
  lastNumber?: number | null
  /** Cells of the closest alternative for the active pattern (hint). */
  hintMask?: number
  /** Cells that form a won pattern. */
  winningMask?: number
  cardNo?: number
  /** Number of cells missing for the active pattern (0 = complete). */
  missing?: number | null
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

export interface BallDisplayProps {
  number: number | null
  size?: 'md' | 'lg' | 'xl'
  /** Change triggers the "new ball" animation. */
  seq?: number
  className?: string
}

export interface NumberBoardProps {
  /** Drawn numbers in draw order. */
  drawn: number[]
  last?: number | null
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

export interface RecentDrawsProps {
  /** Drawn numbers in draw order (component shows the most recent first). */
  drawn: number[]
  max?: number
  className?: string
}

export interface PatternPreviewProps {
  masks: number[]
  /** Cycle through alternatives (default true when masks.length > 1). */
  animate?: boolean
  size?: 'xs' | 'sm' | 'md'
  className?: string
  label?: string
}

export interface ConnectionBadgeProps {
  state: ConnectionState
  className?: string
}

export interface StatusPillProps {
  status: RoomStatus
  pauseReason?: PauseReason
  className?: string
}
