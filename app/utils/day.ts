/** Calendar days as the API writes them: YYYY-MM-DD. */
const DAY_MS = 86_400_000
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`)

/** A complete, existing day. A date being typed passes through values like 0002-12-01. */
export function isDay(v: unknown): v is string {
  return typeof v === 'string' && /^20\d\d-\d\d-\d\d$/.test(v) && addDays(v, 0) === v
}

export function addDays(day: string, n: number) {
  const t = ms(day) + n * DAY_MS
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : ''
}

/** Days from start to end, both included. */
export const countDays = (start: string, end: string) => Math.round((ms(end) - ms(start)) / DAY_MS) + 1

/** Top of a chart axis: at least `max`, and its half is a round whole number. */
export function axisTop(max: number) {
  const half = Math.max(max, 1) / 2
  const p = 10 ** Math.floor(Math.log10(Math.max(half, 1)))
  const step = p >= 10 ? p / 2 : p
  return Math.ceil(half / step) * step * 2
}
