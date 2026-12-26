import { describe, expect, it } from 'vitest'
import { HOME_TARGET, backTarget, leaveConfirm, paths } from './nav'

describe('back destinations (explicit, never history.back)', () => {
  it('screens outside a room go home', () => {
    for (const s of ['create', 'recover', 'claim-host', 'host'] as const) expect(backTarget(s, { code: 'ABC234' })).toEqual(HOME_TARGET)
  })
  it('organizer key: home right after creating; panel when opened from the panel', () => {
    expect(backTarget('host-key', { code: 'ABC234' })).toEqual(HOME_TARGET)
    expect(backTarget('host-key', { code: 'ABC234', fromPanel: true })).toEqual({ to: '/sala/ABC234/organizar', label: 'Painel' })
  })
  it('join/player: home (player leaves the room screen); the organizer goes back to the panel', () => {
    expect(backTarget('join', { code: 'ABC234' })).toEqual(HOME_TARGET)
    expect(backTarget('join', { code: 'ABC234', isHost: true }).to).toBe('/sala/ABC234/organizar')
    expect(backTarget('player', { code: 'ABC234' })).toEqual({ to: '/', label: 'Sair da sala' })
    expect(backTarget('player', { code: 'ABC234', isHost: true }).label).toBe('Painel')
  })
  it('edit stages → panel; TV → home (viewer) or panel (organizer)', () => {
    expect(backTarget('host-edit', { code: 'ABC234' }).to).toBe(paths.host('ABC234'))
    expect(backTarget('tv', { code: 'ABC234' })).toEqual({ to: '/', label: 'Sair da TV' })
    expect(backTarget('tv', { code: 'ABC234', isHost: true }).to).toBe('/sala/ABC234/organizar')
  })
  it('paths', () => {
    expect(paths.hostEdit('ABC234')).toBe('/sala/ABC234/organizar?etapas')
    expect(paths.hostKey('ABC234')).toBe('/sala/ABC234/chave')
  })
})

describe('leave confirmations', () => {
  it('create: only when the form changed', () => {
    expect(leaveConfirm('create', { dirty: false })).toBeNull()
    expect(leaveConfirm('create', { dirty: true })).toMatchObject({ title: 'Descartar a nova partida?', destructive: true })
  })
  it('edit stages: only when changed', () => {
    expect(leaveConfirm('host-edit', { dirty: false })).toBeNull()
    expect(leaveConfirm('host-edit', { dirty: true })?.title).toBe('Descartar as alterações?')
  })
  it('organizer key: until copied/shared/acknowledged', () => {
    expect(leaveConfirm('host-key', { keySaved: false })?.title).toBe('Você guardou a chave?')
    expect(leaveConfirm('host-key', { keySaved: true })).toBeNull()
  })
  it('player: confirm while the game is on (they stay in the room); not after it ended, not for the organizer', () => {
    for (const status of ['lobby', 'running', 'paused'] as const) {
      const c = leaveConfirm('player', { status })
      expect(c?.title).toBe('Sair da sala?')
      expect(c?.description).toMatch(/continua na partida/)
      expect(c?.destructive).toBe(false)
    }
    expect(leaveConfirm('player', { status: 'finished' })).toBeNull()
    expect(leaveConfirm('player', { status: 'running', isHost: true })).toBeNull()
  })
  it('host panel: confirm only mid-game (the room keeps running)', () => {
    expect(leaveConfirm('host', { status: 'lobby' })).toBeNull()
    expect(leaveConfirm('host', { status: 'finished' })).toBeNull()
    expect(leaveConfirm('host', { status: 'running' })?.title).toBe('Voltar ao início?')
    expect(leaveConfirm('host', { status: 'paused' })?.description).toMatch(/Minhas salas/)
  })
  it('screens with nothing to lose never ask', () => {
    for (const s of ['recover', 'join', 'claim-host', 'tv'] as const) expect(leaveConfirm(s, { dirty: true, status: 'running' })).toBeNull()
  })
})
