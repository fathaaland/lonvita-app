import { parse } from 'node-html-parser'

import type { ExtractedEvent, WallTime } from './contracts'
import { decodeBody, type FetchedResource } from './fetch'
import { isValidWallDate } from './time'

/**
 * WordPress webs running The Events Calendar (Modern Tribe) — common among Czech obce and spolky —
 * serve their whole calendar as JSON at /wp-json/tribe/events/v1/events. Asked on the page's own site
 * only, through the import's fetch (robots.txt respected, our User-Agent), and read with no AI.
 */

/** A page WordPress built — its generator, its paths, its REST API link. */
export function looksLikeWordPress(html: string): boolean {
  return (
    /<meta[^>]+name=["']generator["'][^>]+content=["']WordPress/i.test(html) ||
    /\/wp-content\/|\/wp-includes\//i.test(html) ||
    /rel=["']https:\/\/api\.w\.org\/["']/i.test(html)
  )
}

/** Pages of the calendar followed in one read (50 events each). */
const MAX_PAGES = 3

type TribeVenue = { venue?: string; address?: string; city?: string; geo_lat?: number | string; geo_lng?: number | string }
type TribeEvent = {
  id?: number
  title?: string
  description?: string
  url?: string
  start_date?: string
  end_date?: string
  all_day?: boolean
  cost?: string
  image?: { url?: string } | false
  venue?: TribeVenue | TribeVenue[] | []
}

const text = (html: string | undefined): string | null => {
  if (!html) return null
  const value = parse(`<div>${html}</div>`).textContent.replace(/\s+/g, ' ').trim()
  return value || null
}

/** "2026-11-20 18:00:00" — the site's own wall time. */
function wallTimeOf(value: string | undefined, allDay: boolean): WallTime | null {
  const m = value?.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}):(\d{2}))?/)
  if (!m || !isValidWallDate(m[1])) return null
  return { date: m[1], time: !allDay && m[2] ? `${m[2]}:${m[3]}` : null }
}

function toEvent(e: TribeEvent): ExtractedEvent | null {
  const allDay = e.all_day === true
  const start = wallTimeOf(e.start_date, allDay)
  const title = text(e.title)
  if (!start || !title) return null
  const end = wallTimeOf(e.end_date, allDay)
  const venue = Array.isArray(e.venue) ? e.venue[0] : e.venue
  const lat = Number(venue?.geo_lat)
  const lng = Number(venue?.geo_lng)
  const address = [venue?.address, venue?.city].filter((p) => p && p.trim()).join(', ')
  const cost = e.cost?.trim() ?? ''
  const price = Number(cost.replace(/[^\d,.]/g, '').replace(',', '.'))
  const free = /zdarma|volný|vstup volny|free/i.test(cost)
  return {
    title: title.slice(0, 200),
    description: text(e.description)?.slice(0, 1500) ?? null,
    start,
    end: end && (end.date > start.date || (end.time && end.time !== start.time)) ? end : null,
    locationName: venue?.venue?.trim() || null,
    address: address || null,
    lat: Number.isFinite(lat) && lat !== 0 ? lat : null,
    lng: Number.isFinite(lng) && lng !== 0 ? lng : null,
    detailUrl: e.url ?? null,
    categoryNames: [],
    isPaid: free ? false : price > 0 ? true : null,
    priceCzk: !free && price > 0 ? price : null,
    cancelled: false,
    externalId: e.id ? `tribe:${e.id}` : (e.url ?? null),
    imageUrl: e.image && typeof e.image.url === 'string' ? e.image.url : null,
  }
}

/**
 * The events The Events Calendar lists from `from` to `until` (YYYY-MM-DD) on the site of `pageUrl` —
 * null when the site has no such calendar (not there, not JSON, robots.txt says no). Its further pages
 * are followed only on the same site.
 */
export async function readTribeEvents(
  pageUrl: string,
  { from, until }: { from: string; until?: string },
  fetchUrl: (url: string) => Promise<FetchedResource>,
): Promise<ExtractedEvent[] | null> {
  const origin = new URL(pageUrl).origin
  const query = new URLSearchParams({ start_date: from, per_page: '50' })
  if (until) query.set('end_date', `${until} 23:59:59`)
  let next: string | null = `${origin}/wp-json/tribe/events/v1/events?${query}`
  const events: ExtractedEvent[] = []
  for (let page = 0; next && page < MAX_PAGES; page++) {
    let data: { events?: TribeEvent[]; next_rest_url?: string }
    try {
      const resource = await fetchUrl(next)
      data = JSON.parse(decodeBody(resource))
    } catch {
      if (page === 0) return null
      break
    }
    if (!Array.isArray(data?.events)) return page === 0 ? null : events
    for (const e of data.events) {
      const event = toEvent(e)
      if (event) events.push(event)
    }
    next =
      typeof data.next_rest_url === 'string' && new URL(data.next_rest_url, origin).origin === origin ? data.next_rest_url : null
  }
  return events
}
