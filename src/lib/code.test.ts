import { describe, expect, it } from 'vitest'
import { groupKey, inviteLink, isValidCode, normalizeCode, normalizeKey, tvLink } from './code'

describe('room code', () => {
  it('normalizes case, spaces and hyphens', () => {
    expect(normalizeCode(' abc-234 ')).toBe('ABC234')
  })
  it('validates the alphabet and length', () => {
    expect(isValidCode('ABC234')).toBe(true)
    expect(isValidCode('ABC23')).toBe(false)
    expect(isValidCode('ABC230')).toBe(false) // 0 is not in the alphabet
    expect(isValidCode('ABCI34')).toBe(false) // I is not in the alphabet
  })
  it('builds hash links under the Vite base', () => {
    expect(inviteLink('ABC234')).toMatch(/#\/sala\/ABC234$/)
    expect(tvLink('ABC234', 'k1')).toMatch(/#\/sala\/ABC234\/tv\?k=k1$/)
  })
  it('groups and normalizes keys', () => {
    expect(groupKey('abcdefgh12')).toBe('abcd-efgh-12')
    expect(normalizeKey('ABCD-efgh 12')).toBe('abcdefgh12')
  })
})
