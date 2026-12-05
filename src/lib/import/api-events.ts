import type { ExtractedEvent, WallTime } from './contracts'
import { instantToPragueWallTime, isValidWallDate, isValidWallTime } from './time'

/**
 * Events read out of the JSON a page loaded its calendar from (its own API, caught by the browser —
 * lib/import/browser): exact, and with no AI to pay. Whatever shape the site's API has, a list of
 * objects that each carry a name and a start is taken for its events — when at least MIN_API_EVENTS of
 * them are found; otherwise the page is read as usual.
 */

/** Fewer than this found in the page's JSON: likely not its calendar — the page's text is read instead. */
export const MIN_API_EVENTS = 3

const TITLE_KEYS = ['title', 'name', 'nazev', 'název', 'summary', 'headline', 'label', 'subject']
const START_KEYS = [
  'start', 'startdate', 'start_date', 'startsat', 'starts_at', 'datefrom', 'date_from', 'datumod', 'datum_od',
  'od', 'begin', 'dtstart', 'eventdate', 'event_date', 'date', 'datum', 'starttime', 'start_time', 'datetime',
]
const END_KEYS = ['end', 'enddate', 'end_date', 'endsat', 'ends_at', 'dateto', 'date_to', 'datumdo', 'datum_do', 'do', 'dtend', 'endtime', 'end_time']
const PLACE_KEYS = ['location', 'place', 'venue', 'misto', 'místo', 'mistokonani', 'misto_konani', 'locationname', 'location_name']
const ADDRESS_KEYS = ['address', 'adresa', 'street', 'ulice']
const URL_KEYS = ['url', 'link', 'permalink', 'detailurl', 'detail_url', 'href', 'web']
const DESCRIPTION_KEYS = ['description', 'perex', 'popis', 'excerpt', 'annotation', 'anotace', 'summarytext', 'teaser', 'text', 'content']

type Json = unknown
type Fields = Map<string, Json>

const fieldsOf = (o: Record<string, Json>): Fields => {
  const fields: Fields = new Map()
  for (const [key, value] of Object.entries(o)) fields.set(key.toLowerCase(), value)
  // WordPress and the like: { title: { rendered: "…" } }; JSON:API: { attributes: { … } }.
  const attributes = o.attributes
  if (attributes && typeof attributes === 'object' && !Array.isArray(attributes)) {
    for (const [key, value] of Object.entries(attributes as Record<string, Json>)) {
      if (!fields.has(key.toLowerCase())) fields.set(key.toLowerCase(), value)
    }
  }
  return fields
}

const textOf = (value: Json): string | null => {
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const o = value as Record<string, Json>
    for (const key of ['rendered', 'name', 'title', 'text', 'value', 'cs']) {
      if (typeof o[key] === 'string') return o[key] as string
    }
  }
  return null
}

const first = (fields: Fields, keys: string[]): Json => {
  for (const key of keys) if (fields.has(key) && fields.get(key) != null && fields.get(key) !== '') return fields.get(key)
  return undefined
}

const plain = (html: string): string =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()

/** A date (and time) as the API gives it — an ISO string with or without its offset, "12. 3. 2027
 * 18:00", or a Unix timestamp — as Prague wall time. */
export function wallTimeOf(value: Json): WallTime | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 1e9) {
    return instantToPragueWallTime(new Date(value > 1e12 ? value : value * 1000))
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const o = value as Record<string, Json>
    return wallTimeOf(o.dateTime ?? o.datetime ?? o.date ?? o.value)
  }
  if (typeof value !== 'string') return null
  const s = value.trim()
  const iso = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(s)
  if (iso) {
    const [, date, hh, mm, zone] = iso
    if (!isValidWallDate(date)) return null
    if (hh && zone) return instantToPragueWallTime(new Date(s.replace(' ', 'T')))
    const time = hh ? `${hh}:${mm}` : null
    // Midnight with nothing else said is most often "the day", not 0:00.
    return { date, time: time && time !== '00:00' && isValidWallTime(time) ? time : null }
  }
  const czech = /^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/.exec(s)
  if (czech) {
    const [, d, m, y, hh, mm] = czech
    const date = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
    if (!isValidWallDate(date)) return null
    const time = hh ? `${hh.padStart(2, '0')}:${mm}` : null
    return { date, time: time && isValidWallTime(time) ? time : null }
  }
  return null
}

const absoluteUrl = (value: Json, base: string): string | null => {
  const text = textOf(value)
  if (!text) return null
  try {
    const url = new URL(text, base)
    return /^https?:$/.test(url.protocol) ? url.toString() : null
  } catch {
    return null
  }
}

function eventOf(o: Record<string, Json>, base: string): ExtractedEvent | null {
  const fields = fieldsOf(o)
  const title = textOf(first(fields, TITLE_KEYS))
  const start = wallTimeOf(first(fields, START_KEYS))
  if (!title || !start) return null
  const end = wallTimeOf(first(fields, END_KEYS))
  const placeValue = first(fields, PLACE_KEYS)
  const placeObject =
    placeValue && typeof placeValue === 'object' && !Array.isArray(placeValue) ? fieldsOf(placeValue as Record<string, Json>) : null
  const locationName = plain(textOf(placeValue) ?? '') || null
  const address = plain(textOf(first(fields, ADDRESS_KEYS) ?? (placeObject ? first(placeObject, ADDRESS_KEYS) : undefined)) ?? '') || null
  const description = plain(textOf(first(fields, DESCRIPTION_KEYS)) ?? '').slice(0, 1000) || null
  const lat = Number(fields.get('lat') ?? fields.get('latitude') ?? placeObject?.get('lat') ?? placeObject?.get('latitude'))
  const lng = Number(fields.get('lng') ?? fields.get('lon') ?? fields.get('longitude') ?? placeObject?.get('lng') ?? placeObject?.get('longitude'))
  return {
    title: plain(title).slice(0, 200),
    description,
    start,
    end: end && (end.date > start.date || (end.date === start.date && end.time && end.time !== start.time)) ? end : null,
    locationName,
    address: address && address !== locationName ? address : null,
    ...(Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0 ? { lat, lng } : {}),
    detailUrl: absoluteUrl(first(fields, URL_KEYS), base),
    categoryNames: [],
    isPaid: null,
    priceCzk: null,
    cancelled: /zrušen|cancel/i.test(`${textOf(fields.get('status')) ?? ''} ${title}`),
    externalId: textOf(fields.get('id') ?? fields.get('uid') ?? fields.get('uuid')),
  }
}

/** Every list of objects in `json`, however deep. */
function* listsIn(json: Json, depth = 0): Generator<Record<string, Json>[]> {
  if (depth > 6 || !json || typeof json !== 'object') return
  if (Array.isArray(json)) {
    const objects = json.filter((x): x is Record<string, Json> => Boolean(x) && typeof x === 'object' && !Array.isArray(x))
    if (objects.length > 0) yield objects
    for (const item of json.slice(0, 50)) yield* listsIn(item, depth + 1)
    return
  }
  for (const value of Object.values(json as Record<string, Json>)) yield* listsIn(value, depth + 1)
}

/**
 * The events in the JSON a page loaded (`data`) — from `from` to `until` (YYYY-MM-DD) — or an empty
 * list when it doesn't look like a calendar (fewer than MIN_API_EVENTS, or most of a list's objects
 * aren't events).
 */
export function eventsFromApiData(
  data: { url: string; json: string }[],
  { from, until }: { from: string; until?: string },
): ExtractedEvent[] {
  const events = new Map<string, ExtractedEvent>()
  for (const response of data) {
    let json: Json
    try {
      json = JSON.parse(response.json)
    } catch {
      continue
    }
    for (const list of listsIn(json)) {
      const read = list.map((o) => eventOf(o, response.url))
      const found = read.filter((e): e is ExtractedEvent => e !== null)
      // A list where most objects aren't events (menu items, a gallery) isn't the calendar.
      if (found.length < 2 || found.length < list.length * 0.6) continue
      for (const event of found) {
        if (event.start.date < from || (until && event.start.date > until)) continue
        const key = event.externalId
          ? `id:${event.externalId}|${event.start.date}`
          : `${event.title.toLowerCase()}|${event.start.date}|${event.start.time ?? ''}`
        if (!events.has(key)) events.set(key, event)
      }
    }
  }
  return events.size >= MIN_API_EVENTS ? [...events.values()] : []
}
