import { afterEach, describe, expect, it } from 'vitest'
import type { RoomSnapshot, SnapshotWinner } from '@/types/contracts'
import {
  __resetSoundForTests,
  audioStatus,
  installAudioUnlock,
  isMuted,
  playSound,
  setMuted,
  soundForTransition,
  unlockAudio,
} from './sound'

function winner(id: string, player_id: string): SnapshotWinner {
  return {
    id, stage_id: 's1', player_id, player_name: player_id, card_id: 'c', card_no: 1, draw_seq: 1, tie_size: 1,
    selection: 'auto', created_at: '',
  }
}

function snap(seq: number, winners: SnapshotWinner[] = [], over: { version?: number; roomId?: string } = {}): RoomSnapshot {
  return {
    version: over.version ?? seq + winners.length,
    room: { id: over.roomId ?? 'r1', last_draw_seq: seq },
    winners,
  } as unknown as RoomSnapshot
}

describe('soundForTransition', () => {
  it('stays silent on the first snapshot and on unchanged snapshots', () => {
    expect(soundForTransition(null, snap(3), 'me')).toBeNull()
    const a = snap(3)
    expect(soundForTransition(a, snap(3), 'me')).toBeNull()
  })

  it('plays one draw sound even if several balls arrived at once (reconnect catch-up)', () => {
    expect(soundForTransition(snap(3), snap(4), null)).toBe('draw')
    expect(soundForTransition(snap(3), snap(9), null)).toBe('draw')
  })

  it('winner beats draw; my own win plays the fanfare', () => {
    expect(soundForTransition(snap(3), snap(4, [winner('w1', 'other')]), 'me')).toBe('winner')
    expect(soundForTransition(snap(3), snap(4, [winner('w1', 'other'), winner('w2', 'me')]), 'me')).toBe('my_win')
    // host/TV (no player id) never get the "you won" fanfare
    expect(soundForTransition(snap(3), snap(4, [winner('w2', 'me')]), null)).toBe('winner')
  })

  it('only NEW winners count', () => {
    const before = snap(4, [winner('w1', 'me')])
    expect(soundForTransition(before, snap(4, [winner('w1', 'me')], { version: 9 }), 'me')).toBeNull()
    expect(soundForTransition(before, snap(5, [winner('w1', 'me')]), 'me')).toBe('draw')
  })

  it('ignores older snapshots and another room', () => {
    expect(soundForTransition(snap(5), snap(6, [], { version: 1 }), null)).toBeNull()
    expect(soundForTransition(snap(5), snap(6, [], { roomId: 'r2' }), null)).toBeNull()
  })
})

describe('sound runtime without Web Audio (jsdom)', () => {
  afterEach(() => __resetSoundForTests())

  it('never throws and reports unavailable', () => {
    expect(audioStatus()).toBe('unavailable')
    expect(() => unlockAudio()).not.toThrow()
    expect(() => playSound('my_win')).not.toThrow()
    const off = installAudioUnlock()
    expect(() => window.dispatchEvent(new Event('pointerdown'))).not.toThrow()
    off()
  })

  it('mute state lives in memory only', () => {
    const before = { ...localStorage }
    expect(isMuted()).toBe(false)
    setMuted(true)
    expect(isMuted()).toBe(true)
    expect({ ...localStorage }).toEqual(before)
    expect(sessionStorage.length).toBe(0)
  })
})

describe('sound runtime with a fake AudioContext', () => {
  afterEach(() => {
    __resetSoundForTests()
    delete (window as unknown as { AudioContext?: unknown }).AudioContext
  })

  it('creates the context lazily on a gesture and plays only when running and unmuted', async () => {
    let created = 0
    let oscillators = 0
    const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} })
    const node = () => ({ connect() {}, gain: param(), frequency: param(), type: '' })
    class FakeCtx {
      state = 'suspended'
      currentTime = 0
      destination = {}
      onstatechange: (() => void) | null = null
      constructor() {
        created++
      }
      createGain = node
      createBiquadFilter = node
      createOscillator = () => {
        oscillators++
        return { ...node(), start() {}, stop() {} }
      }
      resume() {
        this.state = 'running'
        this.onstatechange?.()
        return Promise.resolve()
      }
      close() {
        return Promise.resolve()
      }
    }
    ;(window as unknown as { AudioContext: unknown }).AudioContext = FakeCtx
    expect(audioStatus()).toBe('locked')
    playSound('draw')
    expect(created).toBe(0) // no context before a gesture
    const off = installAudioUnlock()
    window.dispatchEvent(new Event('pointerdown'))
    await Promise.resolve()
    expect(created).toBe(1)
    expect(audioStatus()).toBe('running')
    playSound('draw')
    expect(oscillators).toBeGreaterThan(0)
    const n = oscillators
    setMuted(true)
    playSound('my_win')
    expect(oscillators).toBe(n)
    off()
  })
})
