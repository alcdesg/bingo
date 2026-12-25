/**
 * Hooks de som: liga/desliga (em memória) e sons disparados pelas mudanças do
 * snapshot (bola nova, ganhador, "Você ganhou!"). Ver src/lib/sound.ts.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { RoomSnapshot } from '@/types/contracts'
import {
  audioStatus,
  installAudioUnlock,
  isMuted,
  playSound,
  setMuted,
  soundForTransition,
  subscribeSound,
  unlockAudio,
  type AudioStatus,
} from '@/lib/sound'

export interface SoundControls {
  muted: boolean
  status: AudioStatus
  toggle(): void
  /** Libera o áudio (chamar num clique: "Ativar som"). */
  unlock(): void
}

export function useSoundControls(): SoundControls {
  const muted = useSyncExternalStore(subscribeSound, isMuted, isMuted)
  const status = useSyncExternalStore(subscribeSound, audioStatus, audioStatus)
  useEffect(() => installAudioUnlock(), [])
  return {
    muted,
    status,
    toggle: () => setMuted(!isMuted()),
    unlock: () => {
      setMuted(false)
      unlockAudio()
    },
  }
}

/**
 * Toca o som da transição do snapshot anterior para o atual (no máximo um por
 * mudança; nada no primeiro carregamento). `meId` = meu player_id (fanfarra
 * quando eu ganho); null no painel/TV.
 */
export function useRoomSounds(snapshot: RoomSnapshot | null, meId: string | null): void {
  const prev = useRef<RoomSnapshot | null>(null)
  useEffect(() => installAudioUnlock(), [])
  useEffect(() => {
    if (!snapshot) return
    const kind = soundForTransition(prev.current, snapshot, meId)
    prev.current = snapshot
    if (kind) playSound(kind)
  }, [snapshot, meId])
}
