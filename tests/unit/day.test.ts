import { describe, expect, it } from 'vitest'
import { addDays, axisTop, countDays, isDay } from '../../app/utils/day'

describe('day helpers', () => {
  it('accepts only complete, existing days', () => {
    expect(isDay('2026-12-20')).toBe(true)
    expect(isDay('2028-02-29')).toBe(true)
    for (const v of ['', '2026-12', '0002-12-20', '2026-02-30', '2026-13-01', undefined, ['2026-12-20']])
      expect(isDay(v)).toBe(false)
  })

  it('moves and counts across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-01-05', -13)).toBe('2026-12-23')
    expect(countDays('2026-12-20', '2026-12-20')).toBe(1)
    expect(countDays('2026-01-01', '2027-01-01')).toBe(366)
  })

  it('gives the axis a top that covers the data and halves to a whole number', () => {
    for (const max of [0, 1, 3, 7, 19, 87, 101, 245, 999, 12_345]) {
      const top = axisTop(max)
      expect(top).toBeGreaterThanOrEqual(max)
      expect(Number.isInteger(top / 2)).toBe(true)
      if (max > 3)
        expect(top).toBeLessThanOrEqual(max * 1.5)
    }
  })
})
