import { useState } from 'react'
import { ArrowDownIcon, ArrowUpIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import type { PatternKey, StageConfig, ThemeKey, TieRule } from '@/types/contracts'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PatternEditor, PatternPreview } from '@/components/bingo'
import { PATTERN_KEYS, patternDefaultName, stageMasks } from '@/engine'
import {
  MAX_CARDS,
  MAX_QUOTA,
  MAX_STAGES,
  PRESETS,
  matchingPreset,
  presetNeedsConfirm,
  stage,
  type FormErrors,
  type RoomForm,
} from '@/lib/config'
import { cn } from '@/lib/utils'
import { THEMES, isDefaultRoomName } from '@/themes/themes'
import { ThemePicker } from '@/themes/ThemePicker'
import { ThemePreview } from '@/themes/ThemePreview'
import { ConfirmDialog } from './ConfirmDialog'
import { Stepper } from './Stepper'

const TIE_HELP: Record<TieRule, string> = {
  all: 'Se mais pessoas completarem no mesmo número, todas ganham.',
  random: 'Se mais pessoas completarem no mesmo número do que há prêmios, o sistema sorteia quem leva.',
}

function patternLabel(key: PatternKey) {
  return key === 'custom' ? 'Personalizado…' : (patternDefaultName(key) ?? key)
}

function previewMasks(st: StageConfig): number[] {
  return stageMasks(st.pattern_key, st.custom_mask) ?? [0]
}

function ToggleRow({
  id,
  label,
  help,
  checked,
  onChange,
  disabled,
}: {
  id: string
  label: string
  help?: string
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
}) {
  return (
    // Rótulo e chave na mesma linha; a ajuda ocupa a largura toda embaixo
    // (no celular estreito não espreme o texto ao lado da chave).
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1">
      <Label htmlFor={id} className="text-base leading-snug">
        {label}
      </Label>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        aria-describedby={help ? `${id}-help` : undefined}
      />
      {help && (
        <p id={`${id}-help`} className="col-span-2 text-sm leading-snug text-muted-foreground">
          {help}
        </p>
      )}
    </div>
  )
}

function StageEditor({
  index,
  value,
  count,
  error,
  expanded,
  onToggle,
  onChange,
  onMove,
  onRemove,
  disabled,
}: {
  index: number
  value: StageConfig
  count: number
  error: string | null
  expanded: boolean
  onToggle: () => void
  onChange: (v: StageConfig) => void
  onMove: (dir: -1 | 1) => void
  onRemove: () => void
  disabled?: boolean
}) {
  const id = `stage-${index}`
  const name = value.pattern_name.trim() || patternLabel(value.pattern_key).replace('…', '')
  return (
    <Card className={cn('gap-3 py-3', error && 'border-destructive')} data-testid={`stage-${index + 1}`}>
      {/* Celular: nome em cima (sem cortar), ações numa linha própria embaixo; ≥ sm: tudo numa linha. */}
      <div className="flex flex-col gap-1 px-3 sm:flex-row sm:items-center sm:gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary font-black text-primary-foreground">
            {index + 1}
          </span>
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md text-left"
          >
            <PatternPreview masks={previewMasks(value)} size="xs" animate={false} className="shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block leading-snug font-bold break-words">{name}</span>
              {!expanded && (
                <span className="line-clamp-2 block text-sm leading-snug break-words text-muted-foreground">
                  {value.prize || 'sem prêmio'} · {value.winners_quota}{' '}
                  {value.winners_quota === 1 ? 'ganhador' : 'ganhadores'}
                </span>
              )}
            </span>
            {expanded ? (
              <ChevronDownIcon aria-hidden="true" className="shrink-0" />
            ) : (
              <ChevronRightIcon aria-hidden="true" className="shrink-0" />
            )}
          </button>
        </div>
        <div className="-mr-1 flex shrink-0 items-center justify-end gap-1 border-t border-dashed pt-1 sm:mr-0 sm:border-0 sm:pt-0">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Mover para cima"
            disabled={disabled || index === 0}
            onClick={() => onMove(-1)}
          >
            <ArrowUpIcon aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Mover para baixo"
            disabled={disabled || index === count - 1}
            onClick={() => onMove(1)}
          >
            <ArrowDownIcon aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Remover etapa"
            disabled={disabled || count <= 1}
            onClick={onRemove}
          >
            <Trash2Icon aria-hidden="true" />
          </Button>
        </div>
      </div>
      {error && !expanded && <p className="px-4 text-sm font-bold text-destructive">{error}</p>}
      {expanded && (
        <CardContent className="flex flex-col gap-4 px-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-pattern`}>Padrão</Label>
            <div className="flex min-w-0 items-center gap-3">
              <PatternPreview masks={previewMasks(value)} size="sm" className="hidden shrink-0 sm:inline-flex" />
              <Select
                value={value.pattern_key}
                disabled={disabled}
                onValueChange={(k) =>
                  onChange({
                    ...value,
                    pattern_key: k as PatternKey,
                    custom_mask: k === 'custom' ? (value.custom_mask ?? 0) : null,
                  })
                }
              >
                <SelectTrigger id={`${id}-pattern`} aria-label="Padrão" className="min-w-0 flex-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PATTERN_KEYS.map((k) => (
                    <SelectItem key={k} value={k}>
                      <PatternPreview masks={stageMasks(k, 0x1ffffff) ?? [0]} size="xs" animate={false} />
                      {patternLabel(k)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {value.pattern_key === 'custom' && (
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-bold">Toque nas casas que formam o desenho</p>
              <PatternEditor
                value={value.custom_mask ?? 0}
                disabled={disabled}
                onChange={(m) => onChange({ ...value, custom_mask: m })}
              />
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-name`}>Nome (opcional)</Label>
            <Input
              id={`${id}-name`}
              maxLength={60}
              placeholder={patternLabel(value.pattern_key).replace('…', '')}
              value={value.pattern_name}
              disabled={disabled}
              onChange={(e) => onChange({ ...value, pattern_name: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-prize`}>Prêmio</Label>
            <Input
              id={`${id}-prize`}
              maxLength={80}
              placeholder="Ex.: Caixa de bombons"
              value={value.prize}
              disabled={disabled}
              aria-invalid={Boolean(error && !value.prize.trim())}
              onChange={(e) => onChange({ ...value, prize: e.target.value })}
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label className="min-w-0 text-base leading-snug">Ganhadores</Label>
            <Stepper
              label="Ganhadores"
              value={value.winners_quota}
              min={1}
              max={MAX_QUOTA}
              disabled={disabled}
              onChange={(v) => onChange({ ...value, winners_quota: v })}
            />
          </div>
          <ToggleRow
            id={`${id}-repeat`}
            label="Quem já ganhou pode ganhar de novo"
            checked={value.allow_repeat_winner}
            disabled={disabled}
            onChange={(v) => onChange({ ...value, allow_repeat_winner: v })}
          />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-tie`}>Se empatar</Label>
            <Select
              value={value.tie_rule}
              disabled={disabled}
              onValueChange={(v) => onChange({ ...value, tie_rule: v as TieRule })}
            >
              <SelectTrigger id={`${id}-tie`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos ganham</SelectItem>
                <SelectItem value="random">Sorteio entre empatados</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground">{TIE_HELP[value.tie_rule]}</p>
          </div>
          {error && <p className="text-sm font-bold text-destructive">{error}</p>}
        </CardContent>
      )}
    </Card>
  )
}

/** Formulário de configuração da sala (Criar sala e Editar etapas). */
export function RoomConfigEditor({
  value,
  onChange,
  errors,
  showName = true,
  showPreview = false,
  disabled = false,
}: {
  value: RoomForm
  onChange: (v: RoomForm) => void
  errors: FormErrors | null
  showName?: boolean
  /** Prévia do tema escolhido (criação: a tela continua neutra). */
  showPreview?: boolean
  disabled?: boolean
}) {
  const [expanded, setExpanded] = useState<number | null>(null)
  // Só edições nas ETAPAS contam: mudar cartelas, pausa ou marcação não pode
  // fazer o modelo rápido pedir confirmação (nem deixar de ser aplicado).
  const [stagesEdited, setStagesEdited] = useState(false)
  const [presetAsk, setPresetAsk] = useState<string | null>(null)
  const { config } = value
  const selectedPreset = matchingPreset(config.stages)

  const set = (patch: Partial<RoomForm['config']>) => onChange({ ...value, config: { ...config, ...patch } })
  // Trocar o tema troca também o nome sugerido, se o organizador ainda não deu um nome próprio.
  const setTheme = (theme: ThemeKey) =>
    onChange({
      name: showName && isDefaultRoomName(value.name) ? THEMES[theme].texts.defaultRoomName : value.name,
      config: { ...config, theme },
    })
  const setStages = (stages: StageConfig[]) => {
    setStagesEdited(true)
    set({ stages })
  }
  const applyPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id)
    if (!p) return
    setExpanded(null)
    onChange({ ...value, config: { ...config, stages: p.stages() } })
    setStagesEdited(false)
    setPresetAsk(null)
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent className="flex flex-col gap-5">
          {showName && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="room-name">Nome da sala</Label>
              <Input
                id="room-name"
                maxLength={60}
                value={value.name}
                disabled={disabled}
                aria-invalid={Boolean(errors?.name)}
                onChange={(e) => onChange({ ...value, name: e.target.value })}
              />
              {errors?.name && <p className="text-sm font-bold text-destructive">{errors.name}</p>}
            </div>
          )}
          <ThemePicker value={config.theme} onChange={setTheme} disabled={disabled} />
          {showPreview && <ThemePreview theme={config.theme} roomName={value.name} />}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-5">
          <div className="flex items-center justify-between gap-3">
            <Label className="min-w-0 text-base leading-snug">Cartelas por jogador</Label>
            <Stepper
              label="Cartelas por jogador"
              value={config.cards_per_player}
              min={1}
              max={MAX_CARDS}
              disabled={disabled}
              onChange={(v) => set({ cards_per_player: v })}
            />
          </div>
          <ToggleRow
            id="late-join"
            label="Entrar depois do início"
            help="Quem chegar atrasado ainda pode entrar e receber cartela."
            checked={config.allow_late_join}
            disabled={disabled}
            onChange={(v) => set({ allow_late_join: v })}
          />
          <ToggleRow
            id="auto-pause"
            label="Pausar quando alguém ganhar"
            help="Recomendado: dá tempo de entregar o prêmio antes de continuar."
            checked={config.auto_pause_on_win}
            disabled={disabled}
            onChange={(v) => set({ auto_pause_on_win: v })}
          />
          <ToggleRow
            id="manual-marking"
            label="Marcação manual"
            help="Cada jogador toca nos números que saírem para marcar. Só vale o que for marcado."
            checked={config.manual_marking}
            disabled={disabled}
            onChange={(v) => set({ manual_marking: v })}
          />
        </CardContent>
      </Card>

      <section className="flex flex-col gap-3" aria-labelledby="stages-title">
        <h2 id="stages-title" className="font-display text-xl font-extrabold">
          Etapas (na ordem do jogo)
        </h2>
        <div className="flex flex-col gap-1.5">
          <p className="text-sm text-muted-foreground" id="presets-label">
            Modelos rápidos:
          </p>
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby="presets-label" data-testid="presets">
            {PRESETS.map((p) => {
              const selected = selectedPreset === p.id
              return (
                <Button
                  key={p.id}
                  variant={selected ? 'default' : 'outline'}
                  size="sm"
                  aria-pressed={selected}
                  data-preset={p.id}
                  disabled={disabled}
                  onClick={() => {
                    if (selected) return
                    if (presetNeedsConfirm(stagesEdited, config.stages)) setPresetAsk(p.id)
                    else applyPreset(p.id)
                  }}
                >
                  {selected && <CheckIcon aria-hidden="true" />}
                  {p.label}
                </Button>
              )
            })}
          </div>
          <p className="text-sm font-bold" data-testid="preset-current" aria-live="polite">
            {selectedPreset
              ? `Vai ser jogado: ${PRESETS.find((p) => p.id === selectedPreset)?.label} (${config.stages.length} ${config.stages.length === 1 ? 'etapa' : 'etapas'})`
              : `Etapas personalizadas (${config.stages.length} ${config.stages.length === 1 ? 'etapa' : 'etapas'})`}
          </p>
        </div>
        {errors?.general && <p className="text-sm font-bold text-destructive">{errors.general}</p>}
        {config.stages.map((st, i) => (
          <StageEditor
            key={i}
            index={i}
            value={st}
            count={config.stages.length}
            error={errors?.stages[i] ?? null}
            expanded={expanded === i}
            disabled={disabled}
            onToggle={() => setExpanded(expanded === i ? null : i)}
            onChange={(v) => setStages(config.stages.map((s, j) => (j === i ? v : s)))}
            onMove={(dir) => {
              const j = i + dir
              const next = [...config.stages]
              ;[next[i], next[j]] = [next[j], next[i]]
              setStages(next)
              if (expanded === i) setExpanded(j)
              else if (expanded === j) setExpanded(i)
            }}
            onRemove={() => {
              setStages(config.stages.filter((_, j) => j !== i))
              setExpanded(null)
            }}
          />
        ))}
        <Button
          variant="outline"
          disabled={disabled || config.stages.length >= MAX_STAGES}
          onClick={() => {
            setStages([...config.stages, stage('line_h', '')])
            setExpanded(config.stages.length)
          }}
        >
          <PlusIcon aria-hidden="true" /> Adicionar etapa
        </Button>
      </section>

      <ConfirmDialog
        open={presetAsk !== null}
        onOpenChange={(o) => !o && setPresetAsk(null)}
        title="Trocar as etapas?"
        description="O modelo substitui as etapas que você já editou."
        confirmLabel="Usar o modelo"
        onConfirm={() => presetAsk && applyPreset(presetAsk)}
      />
    </div>
  )
}
