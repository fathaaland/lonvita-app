/** Czech dates without a formatting library. Intl is available in Hermes; the fallbacks keep an
 * older build from crashing on an unknown locale. */

const dateFmt = new Intl.DateTimeFormat('cs-CZ', {
  weekday: 'short',
  day: 'numeric',
  month: 'numeric',
})
const longDateFmt = new Intl.DateTimeFormat('cs-CZ', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})
const timeFmt = new Intl.DateTimeFormat('cs-CZ', { hour: '2-digit', minute: '2-digit' })

export function formatDate(iso: string): string {
  try {
    return dateFmt.format(new Date(iso))
  } catch {
    return ''
  }
}

export function formatLongDate(iso: string): string {
  try {
    return longDateFmt.format(new Date(iso))
  } catch {
    return formatDate(iso)
  }
}

export function formatTime(iso: string): string {
  try {
    return timeFmt.format(new Date(iso))
  } catch {
    return ''
  }
}

export function formatTimeRange(start: string, end: string | null): string {
  const from = formatTime(start)
  if (!end) return from
  const to = formatTime(end)
  return to && to !== from ? `${from}–${to}` : from
}

export function isPast(iso: string): boolean {
  return new Date(iso).getTime() < Date.now()
}

/** Same calendar day in the phone's timezone — what the home page's "Dnes" means to the reader. */
export function isToday(iso: string): boolean {
  const date = new Date(iso)
  const now = new Date()
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  )
}

/** The next seven days, starting now — matching the web's "Tento týden" filter. */
export function isThisWeek(iso: string): boolean {
  const diff = (new Date(iso).getTime() - Date.now()) / (1000 * 60 * 60 * 24)
  return diff >= 0 && diff <= 7
}

export function formatDistance(km: number): string {
  if (km < 1) return `${Math.round(km * 1000)} m`
  return `${km.toFixed(1).replace('.', ',')} km`
}

/** Great-circle distance in kilometres — good enough to sort "akce v okolí". */
export function distanceKm(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): number {
  const R = 6371
  const dLat = ((to.lat - from.lat) * Math.PI) / 180
  const dLng = ((to.lng - from.lng) * Math.PI) / 180
  const lat1 = (from.lat * Math.PI) / 180
  const lat2 = (to.lat * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

export function formatPrice(cents: number | null | undefined): string {
  if (!cents || cents <= 0) return 'Zdarma'
  return `${Math.round(cents / 100)} Kč`
}
