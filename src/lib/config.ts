/** Configuração de sala: padrão, modelos rápidos, validação local e conversões. */
import type { PatternKey, RoomConfig, RoomSnapshot, StageConfig, TieRule } from '@/types/contracts'
import { FREE_CELL, patternDefaultName, validateMask } from '@/engine'
import { DEFAULT_THEME, THEMES, resolveTheme } from '@/themes/themes'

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
    // id mantido ('natal') por compatibilidade com os testes E2E (data-preset="natal").
    id: 'natal',
    label: 'Padrão',
    stages: () => [
      stage('line_h', 'Lembrancinha', 3, false),
      stage('four_corners', 'Chocolate', 1, false),
      stage('letter_x', 'Prêmio surpresa', 1, false),
      stage('full', 'Prêmio principal', 1, true),
    ],
  },
  {
    id: 'classico',
    label: 'Clássico',
    stages: () => [
      stage('line_h', 'Lembrancinha'),
      stage('four_corners', 'Chocolate'),
      stage('letter_x', 'Prêmio surpresa'),
      stage('full', 'Prêmio principal', 1, true),
    ],
  },
  {
    id: 'rapido',
    label: 'Rápido',
    stages: () => [stage('line_h', 'Lembrancinha', 3), stage('full', 'Prêmio principal', 1, true)],
  },
  { id: 'cheia', label: 'Só cartela cheia', stages: () => [stage('full', 'Prêmio principal', 1, true)] },
]

function sameStage(a: StageConfig, b: StageConfig): boolean {
  return (
    a.pattern_key === b.pattern_key &&
    a.pattern_name.trim() === b.pattern_name.trim() &&
    a.prize.trim() === b.prize.trim() &&
    a.winners_quota === b.winners_quota &&
    a.allow_repeat_winner === b.allow_repeat_winner &&
    a.tie_rule === b.tie_rule &&
    (a.pattern_key !== 'custom' || (a.custom_mask ?? 0) === (b.custom_mask ?? 0))
  )
}

/** Modelo rápido cujas etapas são exatamente estas (para mostrar qual está selecionado), ou null. */
export function matchingPreset(stages: readonly StageConfig[]): string | null {
  for (const p of PRESETS) {
    const ps = p.stages()
    if (ps.length === stages.length && ps.every((st, i) => sameStage(st, stages[i]))) return p.id
  }
  return null
}

/**
 * Trocar para um modelo pede confirmação só se o organizador editou as etapas
 * (opções da sala como cartelas, pausa e marcação não contam) e elas não são
 * mais iguais a nenhum modelo.
 */
export function presetNeedsConfirm(stagesEdited: boolean, stages: readonly StageConfig[]): boolean {
  return stagesEdited && matchingPreset(stages) === null
}

export interface RoomForm {
  name: string
  config: RoomConfig
}

export function defaultForm(): RoomForm {
  return {
    name: THEMES[DEFAULT_THEME].texts.defaultRoomName,
    config: {
      cards_per_player: 1,
      allow_late_join: false,
      auto_pause_on_win: true,
      manual_marking: false,
      theme: DEFAULT_THEME,
      stages: PRESETS[0].stages(),
    },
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
      manual_marking: s.room.manual_marking ?? false,
      theme: resolveTheme(s.room.theme),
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
    manual_marking: Boolean(config.manual_marking),
    theme: resolveTheme(config.theme),
    stages: config.stages.map((st) => ({
      ...st,
      pattern_name: st.pattern_name.trim(),
      prize: st.prize.trim(),
      custom_mask: st.pattern_key === 'custom' ? st.custom_mask : null,
    })),
  }
}

/** O formulário mudou em relação ao inicial (para perguntar antes de descartar)? */
export function isFormDirty(initial: RoomForm, current: RoomForm): boolean {
  return (
    initial.name.trim() !== current.name.trim() ||
    JSON.stringify(toRpcConfig(initial.config)) !== JSON.stringify(toRpcConfig(current.config))
  )
}
