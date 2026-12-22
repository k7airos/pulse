import { describe, expect, it } from 'vitest'
import { bhCutoff, binomialP, fisherP, wilson } from '../../server/utils/stats'

describe('stats helpers', () => {
  // Reference values: scipy.stats.fisher_exact
  it('matches the exact test, including tiny counts and large tables', () => {
    expect(fisherP(1, 10, 11, 14)).toBeCloseTo(0.002759, 5)
    expect(fisherP(0, 200, 28, 800)).toBeCloseTo(0.0029874, 6)
    expect(fisherP(10, 100, 10, 100)).toBe(1)
    expect(fisherP(3, 30, 0, 0)).toBe(1)
    expect(fisherP(0, 50, 0, 50)).toBe(1)
    expect(fisherP(500, 50_000, 1000, 50_000)).toBeLessThan(1e-30)
  })

  it('gives a usable interval at zero conversions', () => {
    const w = wilson(0, 50)
    expect(w.low).toBe(0)
    expect(w.high).toBeCloseTo(0.0713, 3)
    expect(wilson(0, 0)).toEqual({ low: 0, high: 1 })
  })

  it('raises the bar as more groups are compared', () => {
    const noise = Array.from({ length: 39 }, (_, i) => 0.05 + i * 0.024)
    expect(bhCutoff([0.02])).toBe(0.02)
    expect(bhCutoff([0.02, ...noise])).toBe(0)
    expect(bhCutoff([0.0001, 0.02, ...noise])).toBe(0.0001)
    expect(bhCutoff([])).toBe(0)
  })

  it('matches scipy for the exact binomial test', () => {
    expect(binomialP(4, 29, 0.68)).toBeCloseTo(2.3249e-9, 12)
    expect(binomialP(0, 12, 0.4)).toBeCloseTo(0.0024955, 6)
    expect(binomialP(7, 20, 0.35)).toBeCloseTo(1, 6)
    expect(binomialP(1, 60, 0.1)).toBeCloseTo(0.0283618, 6)
  })
})
