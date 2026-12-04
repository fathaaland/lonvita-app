/** Dates the way the event form needs them: a Prague wall-clock date and time, whichever time zone
 * the phone itself is set to. Ported from the web's `src/lib/date.ts` so an event created in the app
 * lands on exactly the same instant as one created on the web. */

const PRAGUE_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Prague',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23',
})

function pragueParts(iso: string) {
  const parts = Object.fromEntries(
    PRAGUE_PARTS.formatToParts(new Date(iso)).map((part) => [part.type, Number(part.value)]),
  ) as Record<'year' | 'month' | 'day' | 'hour' | 'minute', number>
  return parts
}

/** "YYYY-MM-DD" of the day in Prague. */
export function pragueDateKey(iso: string): string {
  const parts = pragueParts(iso)
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`
}

/** "YYYY-MM-DD" suitable for the form, today in Prague when no date is given. */
export function toDateInputValue(date: Date | string = new Date()): string {
  return pragueDateKey(typeof date === 'string' ? date : date.toISOString())
}

/** "HH:MM" in Prague. */
export function toTimeInputValue(iso: string): string {
  const parts = pragueParts(iso)
  return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`
}

function addDaysToKey(key: string, days: number): string {
  const parts = key.split('-').map(Number)
  const year = parts[0] ?? 0
  const month = parts[1] ?? 1
  const day = parts[2] ?? 1
  const next = new Date(Date.UTC(year, month - 1, day + days))
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`
}

/** The day after a "YYYY-MM-DD" value. */
export function nextDateInputValue(value: string): string {
  return addDaysToKey(value, 1)
}

/** The instant a Prague wall time falls on. */
export function pragueWallTimeToDate(key: string, time = '00:00'): Date {
  const dateParts = key.split('-').map(Number)
  const timeParts = time.split(':').map(Number)
  const year = dateParts[0] ?? 0
  const month = dateParts[1] ?? 1
  const day = dateParts[2] ?? 1
  const hour = timeParts[0] ?? 0
  const minute = timeParts[1] ?? 0
  const target = Date.UTC(year, month - 1, day, hour, minute)
  let guess = target - 60 * 60 * 1000
  // Prague is UTC+1 or +2: guess, see what Prague shows for it, correct — twice for a DST switch.
  for (let index = 0; index < 2; index += 1) {
    const parts = pragueParts(new Date(guess).toISOString())
    guess += target - Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute)
  }
  return new Date(guess)
}

export const MULTI_DAY_END_MESSAGE =
  'Vícedenní akce musí končit nejdřív následující den po dni zahájení.'

/** A picker works with a local Date — these convert its value back to the form's strings. */
export function dateKeyFromPicker(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function timeFromPicker(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function datePickerValue(key: string): Date {
  const parts = key.split('-').map(Number)
  const year = parts[0]
  const month = parts[1]
  const day = parts[2]
  return year !== undefined && month !== undefined && day !== undefined
    ? new Date(year, month - 1, day)
    : new Date()
}

export function timePickerValue(time: string): Date {
  const parts = time.split(':').map(Number)
  const date = new Date()
  date.setHours(parts[0] ?? 18, parts[1] ?? 0, 0, 0)
  return date
}
