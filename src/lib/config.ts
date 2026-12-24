/** Configuração de sala: padrão, modelos rápidos, validação local e conversões. */
import type { PatternKey, RoomConfig, RoomSnapshot, StageConfig, TieRule } from '@/types/contracts'
import { FREE_CELL, patternDefaultName, validateMask } from '@/engine'

export const MAX_STAGES = 20
export const MAX_QUOTA = 50
export const MAX_CARDS = 6

export function stage(
  pattern_key: PatternKey,
  prize: string,
  winners_quota = 1,
  allow_repeat_winner = false,
  tie_rule: TieRule = 'all',
): StageConfig {
  return { pattern_key, pattern_name: '', custom_mask: null, prize, winners_quota, allow_repeat_winner, tie_rule }
}

export const PRESETS: { id: string; label: string; stages: () => StageConfig[] }[] = [
  {
    id: 'natal',
    label: 'Natal (padrão)',
    stages: () => [
      stage('line_h', 'Lembrancinha', 3, false),
      stage('four_corners', 'Chocolate', 1, false),
      stage('letter_x', 'Panetone', 1, false),
      stage('full', 'Cesta de Natal', 1, true),
    ],
  },
  {
    id: 'classico',
    label: 'Clássico',
    stages: () => [
      stage('line_h', 'Lembrancinha'),
      stage('four_corners', 'Chocolate'),
      stage('letter_x', 'Panetone'),
      stage('full', 'Cesta de Natal', 1, true),
    ],
  },
  {
    id: 'rapido',
    label: 'Rápido',
    stages: () => [stage('line_h', 'Lembrancinha', 3), stage('full', 'Cesta de Natal', 1, true)],
  },
  { id: 'cheia', label: 'Só cartela cheia', stages: () => [stage('full', 'Cesta de Natal', 1, true)] },
]

export interface RoomForm {
  name: string
  config: RoomConfig
}

export function defaultForm(): RoomForm {
  return {
    name: 'Bingo de Natal',
    config: { cards_per_player: 1, allow_late_join: false, auto_pause_on_win: true, stages: PRESETS[0].stages() },
  }
}

/** Configuração atual de uma sala (para "Editar etapas" e "Nova partida com a mesma configuração"). */
export function formFromSnapshot(s: RoomSnapshot): RoomForm {
  return {
    name: s.room.name,
    config: {
      cards_per_player: s.room.cards_per_player,
      allow_late_join: s.room.allow_late_join,
      auto_pause_on_win: s.room.auto_pause_on_win,
      stages: s.stages.map((st) => ({
        pattern_key: st.pattern_key,
        pattern_name: st.pattern_name === patternDefaultName(st.pattern_key) ? '' : st.pattern_name,
        custom_mask: st.pattern_key === 'custom' ? (st.masks[0] ?? null) : null,
        prize: st.prize,
        winners_quota: st.winners_quota,
        allow_repeat_winner: st.allow_repeat_winner,
        tie_rule: st.tie_rule,
      })),
    },
  }
}

export interface FormErrors {
  name?: string
  stages: (string | null)[]
  general?: string
}

export function validateForm(form: RoomForm, opts: { requireName?: boolean } = {}): FormErrors {
  const errors: FormErrors = { stages: [] }
  const name = form.name.trim()
  if (opts.requireName !== false && (name.length < 1 || name.length > 60)) {
    errors.name = 'Dê um nome para a sala (até 60 caracteres).'
  }
  const { config } = form
  if (config.stages.length < 1) errors.general = 'Adicione pelo menos 1 etapa.'
  if (config.stages.length > MAX_STAGES) errors.general = `No máximo ${MAX_STAGES} etapas.`
  errors.stages = config.stages.map((st) => {
    if (!st.prize.trim()) return "Escreva o prêmio (pode ser 'Surpresa')."
    if (st.prize.trim().length > 80) return 'O prêmio pode ter até 80 caracteres.'
    if (st.pattern_name.trim().length > 60) return 'O nome pode ter até 60 caracteres.'
    if (!Number.isInteger(st.winners_quota) || st.winners_quota < 1 || st.winners_quota > MAX_QUOTA)
      return `Ganhadores: de 1 a ${MAX_QUOTA}.`
    if (st.pattern_key === 'custom') {
      const m = st.custom_mask ?? 0
      if (!validateMask(m) || (m & ~(1 << FREE_CELL)) === 0) return 'Selecione pelo menos 1 casa.'
    }
    return null
  })
  return errors
}

export function hasErrors(e: FormErrors): boolean {
  return Boolean(e.name || e.general || e.stages.some(Boolean))
}

/** Normaliza para envio (apara textos; zera custom_mask fora do 'custom'). */
export function toRpcConfig(config: RoomConfig): RoomConfig {
  return {
    cards_per_player: config.cards_per_player,
    allow_late_join: config.allow_late_join,
    auto_pause_on_win: config.auto_pause_on_win,
    stages: config.stages.map((st) => ({
      ...st,
      pattern_name: st.pattern_name.trim(),
      prize: st.prize.trim(),
      custom_mask: st.pattern_key === 'custom' ? st.custom_mask : null,
    })),
  }
}
