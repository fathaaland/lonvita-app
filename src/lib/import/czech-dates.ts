import type { WallTime } from './contracts'
import { isValidWallDate, isValidWallTime } from './time'

/**
 * Dates and times as Czech web pages write them — "20. 11. 2026", "20.11.", "pátek 20. listopadu",
 * "20.–22. 11.", "2026-11-20", "18:00", "18.00 hod.", "od 18 h", "18:00 – 20:00" — read without any AI
 * (the learned adapter, lib/import/adapter). A year left out is the nearest such date at most a month
 * in the past, as the AI is told to read it (lib/import/ai).
 */

const MONTH_WORDS: [RegExp, number][] = [
  [/^(?:ledna|leden)$/, 1],
  [/^(?:unora|unor)$/, 2],
  [/^(?:brezna|brezen)$/, 3],
  [/^(?:dubna|duben)$/, 4],
  [/^(?:kvetna|kveten)$/, 5],
  [/^(?:cervence|cervenec)$/, 7],
  [/^(?:cervna|cerven)$/, 6],
  [/^(?:srpna|srpen)$/, 8],
  [/^zari$/, 9],
  [/^(?:rijna|rijen)$/, 10],
  [/^(?:listopadu|listopad)$/, 11],
  [/^(?:prosince|prosinec)$/, 12],
]
const MONTH_ALTERNATION =
  'ledna|leden|unora|unor|brezna|brezen|dubna|duben|kvetna|kveten|cervence|cervenec|cervna|cerven|srpna|srpen|zari|rijna|rijen|listopadu|listopad|prosince|prosinec'

const plain = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[   ]/g, ' ')

const pad = (n: number) => String(n).padStart(2, '0')

const monthOf = (word: string): number | null => MONTH_WORDS.find(([re]) => re.test(word))?.[1] ?? null

/** A day and month without a year — the nearest such date at most a month before `today`. */
function withYear(day: number, month: number, year: number | null, today: string): string | null {
  if (year !== null) {
    const date = `${year}-${pad(month)}-${pad(day)}`
    return isValidWallDate(date) ? date : null
  }
  const [ty, tm, td] = today.split('-').map(Number)
  const monthAgo = new Date(Date.UTC(ty, tm - 1, td - 31))
  for (const y of [ty - 1, ty, ty + 1]) {
    const date = `${y}-${pad(month)}-${pad(day)}`
    if (!isValidWallDate(date)) continue
    if (new Date(`${date}T00:00:00Z`).getTime() >= monthAgo.getTime()) return date
  }
  return null
}

const yearOf = (value: string | undefined): number | null => {
  if (!value) return null
  const y = Number(value)
  return y >= 2000 && y < 2100 ? y : null
}

/** A range's first day — in its end's year, or the year before when it runs over New Year. */
function rangeStart(day: number, month: number, year: number | null, end: string | null, today: string): string | null {
  if (year !== null || !end) return withYear(day, month, year, today)
  const endYear = Number(end.slice(0, 4))
  const sameYear = withYear(day, month, endYear, today)
  return sameYear && sameYear > end ? withYear(day, month, endYear - 1, today) : sameYear
}

export type ParsedDate = { start: string; end: string | null; matched: string }

/** The first date (or date range) in `text`, or null. `today` (YYYY-MM-DD) settles a missing year. */
export function parseCzechDate(text: string, today: string): ParsedDate | null {
  const t = plain(text)

  const iso = t.match(/\b(\d{4})-(\d{2})-(\d{2})(?!\d)/)
  // A range written with day numbers: "20.–22. 11. 2026", "20. 11. – 22. 11. 2026", "20.-22. listopadu"
  const numericRange = t.match(/\b(\d{1,2})\.\s*(?:(\d{1,2})\.\s*(\d{4})?\s*)?[-–—]\s*(\d{1,2})\.\s*(\d{1,2})\.(?:\s*(\d{4}))?/)
  const wordRange = t.match(
    new RegExp(
      `\\b(\\d{1,2})\\.\\s*(?:(${MONTH_ALTERNATION})\\s*)?[-–—]\\s*(\\d{1,2})\\.\\s*(${MONTH_ALTERNATION})(?:\\s+(\\d{4}))?`,
    ),
  )
  const numeric = t.match(/\b(\d{1,2})\.\s*(\d{1,2})\.(?:\s*(\d{4}))?/)
  const word = t.match(new RegExp(`\\b(\\d{1,2})\\.\\s*(${MONTH_ALTERNATION})(?:\\s+(\\d{4}))?`))

  // The earliest match in the text wins — a range over its own first date.
  const found = [
    iso && { index: iso.index!, kind: 'iso' as const, m: iso },
    numericRange && { index: numericRange.index!, kind: 'numericRange' as const, m: numericRange },
    wordRange && { index: wordRange.index!, kind: 'wordRange' as const, m: wordRange },
    numeric && { index: numeric.index!, kind: 'numeric' as const, m: numeric },
    word && { index: word.index!, kind: 'word' as const, m: word },
  ]
    .filter((f): f is NonNullable<typeof f> => Boolean(f))
    .sort((a, b) => a.index - b.index || b.m[0].length - a.m[0].length)
  const first = found[0]
  if (!first) return null
  const m = first.m
  const original = text.slice(first.index, first.index + m[0].length)

  switch (first.kind) {
    case 'iso': {
      const date = `${m[1]}-${m[2]}-${m[3]}`
      return isValidWallDate(date) ? { start: date, end: null, matched: original } : null
    }
    case 'numericRange': {
      const endMonth = Number(m[5])
      const endYear = yearOf(m[6])
      const startMonth = m[2] ? Number(m[2]) : endMonth
      const startYear = yearOf(m[3]) ?? endYear
      const end = withYear(Number(m[4]), endMonth, endYear, today)
      const start = rangeStart(Number(m[1]), startMonth, startYear, end, today)
      if (!start) return null
      return { start, end: end && end > start ? end : null, matched: original }
    }
    case 'wordRange': {
      const endMonth = monthOf(m[4])
      if (!endMonth) return null
      const startMonth = m[2] ? monthOf(m[2]) : endMonth
      if (!startMonth) return null
      const end = withYear(Number(m[3]), endMonth, yearOf(m[5]), today)
      const start = rangeStart(Number(m[1]), startMonth, null, end, today)
      if (!start) return null
      return { start, end: end && end > start ? end : null, matched: original }
    }
    case 'numeric': {
      const start = withYear(Number(m[1]), Number(m[2]), yearOf(m[3]), today)
      return start ? { start, end: null, matched: original } : null
    }
    case 'word': {
      const month = monthOf(m[2])
      const start = month ? withYear(Number(m[1]), month, yearOf(m[3]), today) : null
      return start ? { start, end: null, matched: original } : null
    }
  }
}

export type ParsedTime = { start: string | null; end: string | null }

const timeOf = (h: string, m: string | undefined): string | null => {
  const value = `${pad(Number(h))}:${m ?? '00'}`
  return isValidWallTime(value) ? value : null
}

/** The start (and end) time in `text` — "18:00", "18.00 hod.", "od 18 h", "18:00 – 20:00". Never
 * part of a date ("20.11." is no time). */
export function parseCzechTime(text: string): ParsedTime {
  const t = plain(text)
  const clock = '(\\d{1,2})(?::(\\d{2})|\\.(\\d{2})(?!\\s*\\.|\\d))'
  const range = t.match(new RegExp(`(?<![\\d.])${clock}\\s*(?:hod\\.?|h\\b)?\\s*(?:[-–—]|do)\\s*${clock}`))
  if (range) {
    const start = timeOf(range[1], range[2] ?? range[3])
    const end = timeOf(range[4], range[5] ?? range[6])
    if (start) return { start, end }
  }
  const single = t.match(new RegExp(`(?<![\\d.])${clock}`))
  if (single) {
    const start = timeOf(single[1], single[2] ?? single[3])
    if (start) return { start, end: null }
  }
  const hours = t.match(/\b(?:od|v|ve|zacatek|zacatek v)\s+(\d{1,2})\s*(?:h|hod|hodin)\b\.?/)
  if (hours) return { start: timeOf(hours[1], undefined), end: null }
  return { start: null, end: null }
}

/** A date with its time from one piece of text (a list item's "Pá 20. 11. 2026, 18:00"), or null. */
export function parseCzechDateTime(text: string, today: string): { start: WallTime; end: WallTime | null } | null {
  const date = parseCzechDate(text, today)
  if (!date) return null
  // An ISO date-time keeps its own time.
  const isoTime = plain(text).match(/\b\d{4}-\d{2}-\d{2}[t ](\d{2}):(\d{2})/)
  const time = isoTime ? { start: timeOf(isoTime[1], isoTime[2]), end: null } : parseCzechTime(text.replace(date.matched, ' '))
  return {
    start: { date: date.start, time: time.start },
    end: date.end
      ? { date: date.end, time: time.end }
      : time.end && time.start && time.end > time.start
        ? { date: date.start, time: time.end }
        : null,
  }
}
