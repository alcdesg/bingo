/**
 * Derivações de exibição a partir do snapshot (o servidor decide tudo; isto
 * só calcula dicas e destaques para a tela).
 */
import type {
  RoomSnapshot,
  SnapshotCard,
  SnapshotDraw,
  SnapshotStage,
  SnapshotWinner,
} from '@/types/contracts'
import { closestAlternative, markedMask } from '@/engine'

export function drawnNumbers(draws: readonly SnapshotDraw[]): number[] {
  return draws.map((d) => d.number)
}

/** Etapa atual (`current_stage_id`), ou null. */
export function currentStage(s: RoomSnapshot): SnapshotStage | null {
  return s.stages.find((st) => st.id === s.room.current_stage_id) ?? null
}

/** Próxima etapa pendente depois da atual. */
export function nextStage(s: RoomSnapshot): SnapshotStage | null {
  const cur = currentStage(s)
  const after = cur ? cur.position : 0
  return s.stages.find((st) => st.status === 'pending' && st.position > after) ?? null
}

export function stageWinners(s: RoomSnapshot, stageId: string): SnapshotWinner[] {
  return s.winners.filter((w) => w.stage_id === stageId)
}

/** Ganhadores "da vez": os da etapa atual (para o banner de stage_won). */
export function currentWinners(s: RoomSnapshot): SnapshotWinner[] {
  const cur = currentStage(s)
  return cur ? stageWinners(s, cur.id) : []
}

const FREE_BIT = 1 << 12

/**
 * Casas que contam para a cartela: no modo automático, as sorteadas; na
 * marcação manual, as que o jogador marcou (no banco) E já saíram.
 */
export function effectiveMarks(
  card: Pick<SnapshotCard, 'numbers'> & { marked_mask?: number },
  drawn: Iterable<number> | ReadonlySet<number>,
  manual: boolean,
): number {
  const auto = markedMask(card.numbers, drawn)
  if (!manual) return auto
  return ((card.marked_mask ?? 0) | FREE_BIT) & auto
}

/**
 * Máscara vencedora: primeira alternativa da etapa totalmente coberta pelas
 * casas marcadas com os sorteios até o `draw_seq` do ganhador. Na marcação
 * manual, tenta primeiro só com as casas que o jogador marcou (o jogador pode
 * ter desmarcado depois de ganhar: aí cai no cálculo automático).
 */
export function winningMaskFor(
  card: Pick<SnapshotCard, 'numbers'> & { marked_mask?: number },
  stage: Pick<SnapshotStage, 'masks'>,
  draws: readonly SnapshotDraw[],
  drawSeq: number,
  manual = false,
): number {
  const upTo = draws.filter((d) => d.seq <= drawSeq).map((d) => d.number)
  if (manual) {
    const marked = effectiveMarks(card, upTo, true)
    const m = stage.masks.find((x) => (marked & x) === x)
    if (m !== undefined) return m
  }
  const marked = markedMask(card.numbers, upTo)
  return stage.masks.find((m) => (marked & m) === m) ?? 0
}

export interface WinnerView {
  winner: SnapshotWinner
  stage: SnapshotStage | null
  card: SnapshotCard | null
  winningMask: number
}

export function winnerView(s: RoomSnapshot, w: SnapshotWinner): WinnerView {
  const stage = s.stages.find((st) => st.id === w.stage_id) ?? null
  const card =
    s.winner_cards.find((c) => c.id === w.card_id) ?? s.my_cards.find((c) => c.id === w.card_id) ?? null
  const winningMask = stage && card ? winningMaskFor(card, stage, s.draws, w.draw_seq, isManual(s)) : 0
  return { winner: w, stage, card, winningMask }
}

/** A sala usa marcação manual? */
export function isManual(s: RoomSnapshot): boolean {
  return s.room.manual_marking === true
}

/** O jogador pode tocar na cartela agora (marcação manual com a partida em jogo). */
export function canMarkCells(s: RoomSnapshot): boolean {
  return isManual(s) && (s.room.status === 'running' || s.room.status === 'paused')
}

/** Casas a carimbar na marcação manual (as marcadas no banco), ou undefined no modo automático. */
export function displayMarks(s: RoomSnapshot, card: Pick<SnapshotCard, 'marked_mask'>): number | undefined {
  return isManual(s) ? (card.marked_mask ?? 0) | FREE_BIT : undefined
}

export interface CardView {
  card: SnapshotCard
  /** Casas carimbadas na marcação manual (undefined = modo automático, carimbo = sorteado). */
  marks: number | undefined
  hintMask: number
  missing: number | null
  winningMask: number
}

/** O jogador não concorre mais à etapa (já ganhou e a etapa não aceita repetidos, ou já ganhou esta). */
export function playerExcludedFromStage(s: RoomSnapshot, playerId: string, stage: SnapshotStage): boolean {
  const won = s.winners.filter((w) => w.player_id === playerId)
  if (won.some((w) => w.stage_id === stage.id)) return true
  return !stage.allow_repeat_winner && won.length > 0
}

/**
 * Dica (alternativa mais próxima da etapa ativa) e destaque de vitória para
 * cada cartela do jogador. A vitória destacada é a da etapa atual (ou, com a
 * partida encerrada, a última vitória daquela cartela).
 */
export function cardViews(s: RoomSnapshot, drawn: ReadonlySet<number>): CardView[] {
  const stage = currentStage(s)
  const playerId = s.me.player_id
  const playing = s.room.status === 'running' || s.room.status === 'paused'
  const active = playing && stage && stage.status === 'active' ? stage : null
  const excluded = active && playerId ? playerExcludedFromStage(s, playerId, active) : false
  const manual = isManual(s)
  return s.my_cards.map((card) => {
    let hintMask = 0
    let missing: number | null = null
    if (active && !excluded) {
      const best = closestAlternative(effectiveMarks(card, drawn, manual), active.masks)
      if (best) {
        hintMask = best.mask
        missing = best.missing
      }
    }
    const wins = s.winners.filter((w) => w.card_id === card.id)
    const shown =
      s.room.status === 'finished'
        ? wins.at(-1)
        : wins.find((w) => stage !== null && w.stage_id === stage.id)
    const winningMask = shown ? winnerView(s, shown).winningMask : 0
    return { card, marks: displayMarks(s, card), hintMask, missing, winningMask }
  })
}

/** Texto curto "Etapa 2 de 4". */
export function stageCounter(s: RoomSnapshot, stage: SnapshotStage | null): string {
  return stage ? `Etapa ${stage.position} de ${s.stages.length}` : ''
}

export function quotaText(s: RoomSnapshot, stage: SnapshotStage): string {
  const n = stageWinners(s, stage.id).length
  return `${n}/${stage.winners_quota} ${stage.winners_quota === 1 ? 'ganhador' : 'ganhadores'}`
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/**
 * Ganhadores a anunciar agora: os do sorteio atual, quando a sala pausou por
 * vitória (ou segue sem auto-pausa).
 */
export function bannerWinners(s: RoomSnapshot): SnapshotWinner[] {
  const r = s.room
  const show =
    (r.status === 'paused' && r.pause_reason === 'stage_won') || (r.status === 'running' && !r.auto_pause_on_win)
  return show ? s.winners.filter((w) => w.draw_seq === r.last_draw_seq) : []
}

export function stageName(st: Pick<SnapshotStage, 'pattern_name' | 'pattern_key'>): string {
  return st.pattern_name || st.pattern_key
}
