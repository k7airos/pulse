/** Significance helpers for small counts: most sites have a handful of conversions, where a z-test misleads. */

const logFact: number[] = [0]

function lnFact(n: number) {
  for (let i = logFact.length; i <= n; i++)
    logFact.push(logFact[i - 1]! + Math.log(i))
  return logFact[n]!
}

/** Two-sided Fisher exact test: c1 of n1 converted vs c2 of n2. */
export function fisherP(c1: number, n1: number, c2: number, n2: number) {
  const k = c1 + c2
  if (!n1 || !n2 || !k || k === n1 + n2)
    return 1
  const base = lnFact(n1) + lnFact(n2) + lnFact(k) + lnFact(n1 + n2 - k) - lnFact(n1 + n2)
  const prob = (x: number) => Math.exp(base - lnFact(x) - lnFact(n1 - x) - lnFact(k - x) - lnFact(n2 - k + x))
  const observed = prob(c1) * (1 + 1e-7)
  let p = 0
  for (let x = Math.max(0, k - n2); x <= Math.min(n1, k); x++) {
    const px = prob(x)
    if (px <= observed)
      p += px
  }
  return Math.min(1, p)
}

/** Two-sided exact binomial test: k successes in n trials when the expected share is `share` (0–1, exclusive). */
export function binomialP(k: number, n: number, share: number) {
  const prob = (x: number) => Math.exp(lnFact(n) - lnFact(x) - lnFact(n - x) + x * Math.log(share) + (n - x) * Math.log(1 - share))
  const observed = prob(k) * (1 + 1e-7)
  let p = 0
  for (let x = 0; x <= n; x++) {
    const px = prob(x)
    if (px <= observed)
      p += px
  }
  return Math.min(1, p)
}

/** 95% Wilson interval for a conversion rate. */
export function wilson(c: number, n: number) {
  if (!n)
    return { low: 0, high: 1 }
  const z2 = 1.96 ** 2
  const p = c / n
  const mid = p + z2 / (2 * n)
  const half = 1.96 * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)
  return { low: Math.max(0, (mid - half) / (1 + z2 / n)), high: Math.min(1, (mid + half) / (1 + z2 / n)) }
}

/** Benjamini–Hochberg: the p-value cutoff that keeps false findings under `q` across all comparisons made. */
export function bhCutoff(pValues: number[], q = 0.1) {
  const sorted = [...pValues].sort((a, b) => a - b)
  let cutoff = 0
  sorted.forEach((p, i) => {
    if (p <= ((i + 1) / sorted.length) * q)
      cutoff = p
  })
  return cutoff
}
