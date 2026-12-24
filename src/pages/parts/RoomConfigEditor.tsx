import { useState } from 'react'
import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, ChevronRightIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import type { PatternKey, StageConfig, TieRule } from '@/types/contracts'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PatternEditor, PatternPreview } from '@/components/bingo'
import { PATTERN_KEYS, patternDefaultName, stageMasks } from '@/engine'
import { MAX_CARDS, MAX_QUOTA, MAX_STAGES, PRESETS, stage, type FormErrors, type RoomForm } from '@/lib/config'
import { cn } from '@/lib/utils'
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
    <div className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-0.5">
        <Label htmlFor={id} className="text-base">
          {label}
        </Label>
        {help && <p className="text-sm text-muted-foreground">{help}</p>}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} className="mt-1" />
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
      <div className="flex items-center gap-2 px-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary font-black text-primary-foreground">
          {index + 1}
        </span>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left"
        >
          <PatternPreview masks={previewMasks(value)} size="xs" animate={false} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-bold">{name}</span>
            {!expanded && (
              <span className="block truncate text-sm text-muted-foreground">
                {value.prize || 'sem prêmio'} · {value.winners_quota}{' '}
                {value.winners_quota === 1 ? 'ganhador' : 'ganhadores'}
              </span>
            )}
          </span>
          {expanded ? <ChevronDownIcon aria-hidden="true" /> : <ChevronRightIcon aria-hidden="true" />}
        </button>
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
      {error && !expanded && <p className="px-4 text-sm font-bold text-destructive">{error}</p>}
      {expanded && (
        <CardContent className="flex flex-col gap-4 px-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-pattern`}>Padrão</Label>
            <div className="flex items-center gap-3">
              <PatternPreview masks={previewMasks(value)} size="sm" />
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
                <SelectTrigger id={`${id}-pattern`} aria-label="Padrão">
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
              placeholder="Ex.: Panetone"
              value={value.prize}
              disabled={disabled}
              aria-invalid={Boolean(error && !value.prize.trim())}
              onChange={(e) => onChange({ ...value, prize: e.target.value })}
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <Label className="text-base">Ganhadores</Label>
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
  disabled = false,
}: {
  value: RoomForm
  onChange: (v: RoomForm) => void
  errors: FormErrors | null
  showName?: boolean
  disabled?: boolean
}) {
  const [expanded, setExpanded] = useState<number | null>(null)
  const [touched, setTouched] = useState(false)
  const [presetAsk, setPresetAsk] = useState<string | null>(null)
  const { config } = value

  const set = (patch: Partial<RoomForm['config']>) => {
    setTouched(true)
    onChange({ ...value, config: { ...config, ...patch } })
  }
  const setStages = (stages: StageConfig[]) => set({ stages })
  const applyPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id)
    if (!p) return
    setExpanded(null)
    onChange({ ...value, config: { ...config, stages: p.stages() } })
    setTouched(false)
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
          <div className="flex items-center justify-between gap-4">
            <Label className="text-base">Cartelas por jogador</Label>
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
        </CardContent>
      </Card>

      <section className="flex flex-col gap-3" aria-labelledby="stages-title">
        <h2 id="stages-title" className="font-display text-xl font-extrabold">
          Etapas (na ordem do jogo)
        </h2>
        <div className="flex flex-col gap-1.5">
          <p className="text-sm text-muted-foreground">Modelos rápidos:</p>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <Button
                key={p.id}
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => (touched ? setPresetAsk(p.id) : applyPreset(p.id))}
              >
                {p.label}
              </Button>
            ))}
          </div>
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
