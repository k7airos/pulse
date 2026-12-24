export interface DualAxisPoint {
  label: string
  barValue?: number
  lineValue?: number
}

export interface ResonanceSeries {
  key: string
  label: string
  color: string
  /** Keeps lines of the same shape apart where they cover each other. */
  dashed?: boolean
  values: number[]
}

export function safeNum(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(val)
  return Number.isFinite(n) ? n : fallback
}

export function safeHref(url?: string | null): string | null {
  if (!url)
    return null
  const trimmed = url.trim()
  if (/^https?:\/\//i.test(trimmed))
    return trimmed
  return null
}

export function parseOptionalInt(
  val: string | number | null | undefined,
  min?: number,
  max?: number,
): number | undefined {
  if (val === null || val === undefined)
    return undefined
  const raw = String(val).trim()
  if (raw === '')
    return undefined
  const n = Number(raw)
  if (!Number.isInteger(n))
    return undefined
  if (min !== undefined && n < min)
    return undefined
  if (max !== undefined && n > max)
    return undefined
  return n
}

export function formatMultiplier(val: number | null | undefined, na = '—'): string {
  if (val === null || val === undefined || !Number.isFinite(val))
    return na
  return `${val.toFixed(2)}x`
}

export function formatPctRate(val: number | null | undefined, digits = 1, na = '—'): string {
  if (val === null || val === undefined || !Number.isFinite(val))
    return na
  const factor = 10 ** digits
  return `${Math.round(val * 100 * factor) / factor}%`
}

export function formatPValue(val: number | null | undefined, na = '—'): string {
  if (val === null || val === undefined || !Number.isFinite(val))
    return na
  if (val < 0.0001)
    return '<0.0001'
  return val.toFixed(4)
}

export function niceTicks(maxVal: number, count = 4): number[] {
  const safeMax = Number.isFinite(maxVal) && maxVal > 0 ? maxVal : 4
  const step = safeMax / Math.max(count, 1)
  const ticks: number[] = []
  for (let i = count; i >= 0; i--) {
    const raw = step * i
    ticks.push(safeMax >= 10 ? Math.round(raw) : Math.round(raw * 10) / 10)
  }
  return ticks
}

export function normalizeSeries(values: number[]): number[] {
  const finite = values.map(v => safeNum(v, 0))
  const max = Math.max(...finite, 0)
  if (max <= 0)
    return finite.map(() => 0)
  return finite.map(v => v / max)
}
