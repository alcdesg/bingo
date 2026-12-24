import { describe, expect, it } from 'vitest'
import { ballLabel, columnFor, columnRange, isBallNumber, letterFor } from './constants'

describe('constants', () => {
  it('maps every ball 1..75 to its column letter', () => {
    const expected = 'BIN GO'.replace(' ', '')
    for (let n = 1; n <= 75; n++) {
      expect(letterFor(n)).toBe(expected[Math.floor((n - 1) / 15)])
    }
    expect([1, 15, 16, 30, 31, 45, 46, 60, 61, 75].map(letterFor).join('')).toBe('BBIINNGGOO')
  })

  it('gives column ranges', () => {
    expect([0, 1, 2, 3, 4].map(columnRange)).toEqual([
      [1, 15],
      [16, 30],
      [31, 45],
      [46, 60],
      [61, 75],
    ])
    expect(() => columnRange(5)).toThrow(RangeError)
    expect(() => columnRange(-1)).toThrow(RangeError)
    expect(() => columnRange(1.5)).toThrow(RangeError)
  })

  it('rejects invalid ball numbers', () => {
    for (const bad of [0, 76, -1, 1.5, Number.NaN]) {
      expect(isBallNumber(bad)).toBe(false)
      expect(() => columnFor(bad)).toThrow(RangeError)
    }
    expect(isBallNumber('7')).toBe(false)
    expect(columnFor(45)).toBe(2)
  })

  it('formats ball labels', () => {
    expect(ballLabel(7)).toBe('B-7')
    expect(ballLabel(75)).toBe('O-75')
  })
})
