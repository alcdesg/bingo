import { describe, expect, it } from 'vitest'
import { cellBit, cellIndex, cellsFromMask, colMask, hasCell, maskFromCells, popcount, rowMask, validateMask } from './mask'

describe('mask helpers', () => {
  it('cellBit / cellIndex', () => {
    expect(cellBit(0)).toBe(1)
    expect(cellBit(12)).toBe(4096)
    expect(cellBit(24)).toBe(16777216)
    expect(() => cellBit(25)).toThrow(RangeError)
    expect(() => cellBit(-1)).toThrow(RangeError)
    expect(cellIndex(0, 0)).toBe(0)
    expect(cellIndex(2, 2)).toBe(12)
    expect(cellIndex(4, 4)).toBe(24)
    expect(cellIndex(1, 3)).toBe(8)
    expect(() => cellIndex(5, 0)).toThrow(RangeError)
  })

  it('round-trips cells ↔ mask', () => {
    const cells = [0, 3, 12, 17, 24]
    const m = maskFromCells(cells)
    expect(cellsFromMask(m)).toEqual(cells)
    expect(popcount(m)).toBe(5)
    expect(hasCell(m, 17)).toBe(true)
    expect(hasCell(m, 18)).toBe(false)
    expect(maskFromCells([])).toBe(0)
    for (let i = 0; i < 25; i++) expect(cellsFromMask(1 << i)).toEqual([i])
  })

  it('popcount', () => {
    expect(popcount(0)).toBe(0)
    expect(popcount(0x1ffffff)).toBe(25)
    expect(popcount(0b1011)).toBe(3)
  })

  it('row and column masks', () => {
    expect(cellsFromMask(rowMask(0))).toEqual([0, 1, 2, 3, 4])
    expect(cellsFromMask(rowMask(4))).toEqual([20, 21, 22, 23, 24])
    expect(cellsFromMask(colMask(0))).toEqual([0, 5, 10, 15, 20])
    expect(cellsFromMask(colMask(2))).toEqual([2, 7, 12, 17, 22])
  })

  it('validateMask: 0 < mask < 2^25', () => {
    expect(validateMask(1)).toBe(true)
    expect(validateMask(2 ** 25 - 1)).toBe(true)
    expect(validateMask(0)).toBe(false)
    expect(validateMask(-1)).toBe(false)
    expect(validateMask(2 ** 25)).toBe(false)
    expect(validateMask(2 ** 31 - 1)).toBe(false)
    expect(validateMask(1.5)).toBe(false)
    expect(validateMask(null)).toBe(false)
    expect(validateMask('31')).toBe(false)
  })
})
