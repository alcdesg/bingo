/**
 * Sons do bingo, sintetizados com Web Audio (sem arquivos, sem rede).
 *
 * - Um único AudioContext, criado/retomado no primeiro gesto do usuário
 *   (política de autoplay dos navegadores).
 * - Liga/desliga só em memória (não persiste; docs/architecture.md §7.1).
 * - Nunca lança: sem Web Audio (jsdom, navegador antigo) tudo vira no-op.
 */
import type { RoomSnapshot } from '@/types/contracts'

export type SoundKind = 'draw' | 'winner' | 'my_win' | 'mark' | 'unmark'
export type AudioStatus = 'unavailable' | 'locked' | 'running'

/**
 * Qual som tocar na passagem de um snapshot para o seguinte (função pura).
 * - Primeiro snapshot (prev null) ou outra sala: nada.
 * - Snapshot mais velho (versão menor): nada.
 * - Ganhador novo: fanfarra se algum for eu; senão o jingle de ganhador.
 * - Senão, bola nova (seq maior): um "plim" só, mesmo que tenham chegado várias.
 * No máximo um som por transição (reconexão que traz muita coisa = um som).
 */
export function soundForTransition(
  prev: RoomSnapshot | null,
  next: RoomSnapshot | null,
  meId: string | null,
): SoundKind | null {
  if (!prev || !next) return null
  if (prev.room.id !== next.room.id) return null
  if (next.version < prev.version) return null
  const known = new Set(prev.winners.map((w) => w.id))
  const fresh = next.winners.filter((w) => !known.has(w.id))
  if (fresh.length > 0) {
    return meId != null && fresh.some((w) => w.player_id === meId) ? 'my_win' : 'winner'
  }
  if (next.room.last_draw_seq > prev.room.last_draw_seq) return 'draw'
  return null
}

// ---------- estado (em memória) ----------

type Ctor = typeof AudioContext
let ctx: AudioContext | null = null
let master: GainNode | null = null
let muted = false
const listeners = new Set<() => void>()

function emit() {
  for (const l of listeners) {
    try {
      l()
    } catch {
      /* ignora */
    }
  }
}

function audioCtor(): Ctor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { AudioContext?: Ctor; webkitAudioContext?: Ctor }
  return w.AudioContext ?? w.webkitAudioContext ?? null
}

export function subscribeSound(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function isMuted(): boolean {
  return muted
}

export function setMuted(value: boolean): void {
  if (muted === value) return
  muted = value
  if (!value) unlockAudio()
  emit()
}

export function audioStatus(): AudioStatus {
  if (!audioCtor()) return 'unavailable'
  return ctx?.state === 'running' ? 'running' : 'locked'
}

/** Cria/retoma o AudioContext. Chamar a partir de um gesto do usuário. */
export function unlockAudio(): void {
  try {
    if (!ctx) {
      const C = audioCtor()
      if (!C) return
      ctx = new C()
      master = ctx.createGain()
      master.gain.value = 0.55
      master.connect(ctx.destination)
      ctx.onstatechange = emit
    }
    if (ctx.state !== 'running') {
      void ctx.resume().then(emit, () => {})
    }
  } catch {
    ctx = null
    master = null
  }
  emit()
}

let installed = 0
let removeGlobal: (() => void) | null = null

/** Escuta o primeiro toque/tecla da página para liberar o áudio. Devolve a limpeza. */
export function installAudioUnlock(): () => void {
  if (typeof window === 'undefined') return () => {}
  installed += 1
  if (!removeGlobal) {
    const onGesture = () => {
      unlockAudio()
      if (ctx?.state === 'running') removeGlobal?.()
    }
    window.addEventListener('pointerdown', onGesture, true)
    window.addEventListener('keydown', onGesture, true)
    window.addEventListener('touchend', onGesture, true)
    removeGlobal = () => {
      window.removeEventListener('pointerdown', onGesture, true)
      window.removeEventListener('keydown', onGesture, true)
      window.removeEventListener('touchend', onGesture, true)
      removeGlobal = null
    }
  }
  return () => {
    installed -= 1
    if (installed <= 0) {
      installed = 0
      removeGlobal?.()
    }
  }
}

// ---------- síntese ----------

interface Note {
  /** segundos a partir de agora */
  at: number
  freq: number
  dur: number
  type?: OscillatorType
  gain?: number
  /** filtro passa-baixa (Hz), para "metais" mais macios */
  lowpass?: number
}

function playNotes(notes: Note[]): void {
  if (!ctx || !master) return
  const t0 = ctx.currentTime + 0.01
  for (const n of notes) {
    const osc = ctx.createOscillator()
    const env = ctx.createGain()
    osc.type = n.type ?? 'sine'
    osc.frequency.setValueAtTime(n.freq, t0 + n.at)
    const peak = n.gain ?? 0.3
    const start = t0 + n.at
    const end = start + n.dur
    env.gain.setValueAtTime(0.0001, start)
    env.gain.exponentialRampToValueAtTime(peak, start + 0.012)
    env.gain.exponentialRampToValueAtTime(0.0001, end)
    let out: AudioNode = env
    osc.connect(env)
    if (n.lowpass) {
      const f = ctx.createBiquadFilter()
      f.type = 'lowpass'
      f.frequency.value = n.lowpass
      env.connect(f)
      out = f
    }
    out.connect(master)
    osc.start(start)
    osc.stop(end + 0.05)
  }
}

const HZ = (midi: number) => 440 * 2 ** ((midi - 69) / 12)
// C5 = 72
const C5 = 72
const E5 = 76
const G5 = 79
const C6 = 84
const E6 = 88
const G6 = 91
const C7 = 96

/** Sino: fundamental + parcial agudo curto. */
function bell(at: number, midi: number, dur: number, gain = 0.28): Note[] {
  return [
    { at, freq: HZ(midi), dur, type: 'sine', gain },
    { at, freq: HZ(midi) * 2.76, dur: dur * 0.35, type: 'sine', gain: gain * 0.25 },
    { at, freq: HZ(midi) * 2, dur: dur * 0.6, type: 'triangle', gain: gain * 0.15 },
  ]
}

const SOUNDS: Record<SoundKind, () => Note[]> = {
  // "plim": duas notas de sino
  draw: () => [...bell(0, G6, 0.45), ...bell(0.09, C7, 0.7, 0.24)],
  // jingle curto de ganhador (outra pessoa)
  winner: () => [
    ...[C5, E5, G5].map((m, i) => ({ at: i * 0.11, freq: HZ(m), dur: 0.16, type: 'triangle' as const, gain: 0.3 })),
    { at: 0.33, freq: HZ(C6), dur: 0.5, type: 'triangle', gain: 0.32 },
    ...bell(0.33, E6, 0.6, 0.12),
  ],
  // "Você ganhou!": fanfarra (tan-tan-tan-taaaam) + acorde + brilho
  my_win: () => {
    const brass = (at: number, m: number, dur: number, gain = 0.2): Note[] => [
      { at, freq: HZ(m), dur, type: 'sawtooth', gain, lowpass: 2600 },
      { at, freq: HZ(m) * 1.005, dur, type: 'square', gain: gain * 0.35, lowpass: 1800 },
    ]
    const notes: Note[] = [
      ...brass(0, G5, 0.13),
      ...brass(0.15, G5, 0.13),
      ...brass(0.3, G5, 0.13),
      ...brass(0.45, C6, 0.5, 0.24),
      ...brass(1.0, G5, 0.14),
      ...brass(1.16, C6, 0.14),
      // acorde final C-E-G
      ...brass(1.32, C6, 1.1, 0.18),
      ...brass(1.32, E6, 1.1, 0.14),
      ...brass(1.32, G6, 1.1, 0.12),
      { at: 1.32, freq: HZ(C5 - 12), dur: 1.1, type: 'triangle', gain: 0.25 },
    ]
    // brilho de sininhos no fim
    ;[C7, G6, E6 + 12, C7 + 7, C7 + 12].forEach((m, i) => notes.push(...bell(1.45 + i * 0.09, m, 0.5, 0.1)))
    return notes
  },
  mark: () => [{ at: 0, freq: 1760, dur: 0.06, type: 'sine', gain: 0.18 }],
  unmark: () => [{ at: 0, freq: 880, dur: 0.05, type: 'sine', gain: 0.12 }],
}

/** Toca um som (se ligado e o áudio estiver liberado). Nunca lança. */
export function playSound(kind: SoundKind): void {
  if (muted) return
  try {
    if (!ctx || ctx.state !== 'running') return
    playNotes(SOUNDS[kind]())
  } catch {
    /* sem som, sem erro */
  }
}

/** Só para testes: volta ao estado inicial. */
export function __resetSoundForTests(): void {
  try {
    void ctx?.close()
  } catch {
    /* ignora */
  }
  ctx = null
  master = null
  muted = false
  removeGlobal?.()
  installed = 0
  emit()
}
