/** Capacity and timing rules shared with the web app. */

export const UNLIMITED_CAPACITY = 999999999

export const isUnlimitedCapacity = (capacity: number): boolean => capacity >= UNLIMITED_CAPACITY

export const SMS_LARGE_EVENT_CAPACITY = 50

export const EVENT_CANCELLATION_CUTOFF_HOURS = 3

export function canCancelEvent(startIso: string, now: number = Date.now()): boolean {
  return now <= new Date(startIso).getTime() - EVENT_CANCELLATION_CUTOFF_HOURS * 60 * 60 * 1000
}

/** An event has taken place once its end (single-day: its start) is past. */
export function hasEventEnded(
  startIso: string | null | undefined,
  endIso?: string | null,
  now: number = Date.now(),
): boolean {
  const endsAt = new Date(endIso ?? startIso ?? '').getTime()
  return !Number.isNaN(endsAt) && endsAt < now
}

export const ACCESSIBILITY_OPTIONS = [
  { value: 'wheelchair_access', label: 'Bezbariérový přístup' },
  { value: 'induction_loop', label: 'Indukční smyčka' },
  { value: 'seating', label: 'Možnost sezení' },
  { value: 'accessible_wc', label: 'WC pro invalidy' },
] as const
