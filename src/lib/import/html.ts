import { parse, type HTMLElement, NodeType, type Node } from 'node-html-parser'

import { capacityOf, IMPORT_LIMITS, type ExtractedEvent, type WallTime } from './contracts'
import { instantToPragueWallTime, isValidWallDate } from './time'

const absolute = (href: string | undefined | null, base: string): string | null => {
  if (!href) return null
  try {
    const url = new URL(href.trim(), base)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    url.hash = ''
    return url.toString()
  } catch {
    return null
  }
}

const stripTags = (value: string): string => parse(`<div>${value}</div>`).textContent.replace(/\s+/g, ' ').trim()

// --- schema.org Event (JSON-LD) ----------------------------------------------------------

/** An ISO date or date-time as a Prague wall time: with an offset it's an instant, without one it's
 * read as written. */
export function isoToWallTime(value: unknown): WallTime | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  const dateOnly = text.match(/^(\d{4}-\d{2}-\d{2})$/)
  if (dateOnly) return isValidWallDate(dateOnly[1]) ? { date: dateOnly[1], time: null } : null
  const local = text.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/)
  if (local) return isValidWallDate(local[1]) ? { date: local[1], time: `${local[2]}:${local[3]}` } : null
  const instant = new Date(text)
  return Number.isNaN(instant.getTime()) ? null : instantToPragueWallTime(instant)
}

type JsonObject = Record<string, unknown>

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

const typesOf = (node: JsonObject): string[] => {
  const type = node['@type']
  return (Array.isArray(type) ? type : [type]).filter((t): t is string => typeof t === 'string')
}

const isEventType = (node: JsonObject) => typesOf(node).some((t) => /Event$/.test(t) || t === 'Festival')

const firstOf = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value)

const textOf = (value: unknown): string | null => {
  const v = firstOf(value)
  if (typeof v === 'string') return v.trim() || null
  if (isObject(v) && typeof v['@value'] === 'string') return (v['@value'] as string).trim() || null
  return null
}

function locationOf(value: unknown): Pick<ExtractedEvent, 'locationName' | 'address' | 'lat' | 'lng'> {
  const location = firstOf(value)
  if (typeof location === 'string') return { locationName: location.trim() || null, address: null, lat: null, lng: null }
  if (!isObject(location)) return { locationName: null, address: null, lat: null, lng: null }
  const rawAddress = firstOf(location.address)
  const address =
    typeof rawAddress === 'string'
      ? rawAddress
      : isObject(rawAddress)
        ? [rawAddress.streetAddress, rawAddress.addressLocality].filter((p) => typeof p === 'string' && p.trim()).join(', ')
        : null
  const geo = isObject(location.geo) ? location.geo : null
  const lat = geo ? Number(geo.latitude) : NaN
  const lng = geo ? Number(geo.longitude) : NaN
  return {
    locationName: textOf(location.name),
    address: address || null,
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
  }
}

function priceOf(event: JsonObject): Pick<ExtractedEvent, 'isPaid' | 'priceCzk'> {
  if (event.isAccessibleForFree === true || event.isAccessibleForFree === 'true') return { isPaid: false, priceCzk: null }
  const offer = firstOf(event.offers)
  if (!isObject(offer)) return { isPaid: null, priceCzk: null }
  const price = Number(String(offer.price ?? offer.lowPrice ?? '').replace(',', '.'))
  if (!Number.isFinite(price)) return { isPaid: null, priceCzk: null }
  const currency = typeof offer.priceCurrency === 'string' ? offer.priceCurrency.toUpperCase() : 'CZK'
  return { isPaid: price > 0, priceCzk: price > 0 && currency === 'CZK' ? price : null }
}

function collectEventNodes(value: unknown, found: JsonObject[], depth = 0): void {
  if (depth > 8) return
  if (Array.isArray(value)) {
    for (const item of value) collectEventNodes(item, found, depth + 1)
    return
  }
  if (!isObject(value)) return
  if (isEventType(value)) {
    found.push(value)
    return
  }
  for (const nested of Object.values(value)) collectEventNodes(nested, found, depth + 1)
}

/** schema.org Events the page declares about itself (ticket portals, some CMS) — no AI needed. */
export function extractJsonLdEvents(html: string, pageUrl: string): ExtractedEvent[] {
  const root = parse(html)
  const nodes: JsonObject[] = []
  for (const script of root.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      collectEventNodes(JSON.parse(script.rawText), nodes)
    } catch {
      // A broken block among the others — the rest still count.
    }
  }

  const events: ExtractedEvent[] = []
  for (const node of nodes) {
    const title = textOf(node.name)
    const start = isoToWallTime(node.startDate)
    if (!title || !start) continue
    const status = String(node.eventStatus ?? '')
    const description = textOf(node.description)
    const url = absolute(textOf(node.url) ?? textOf(node['@id']), pageUrl)
    const image = firstOf(node.image)
    events.push({
      title: stripTags(title).slice(0, 200),
      description: description ? stripTags(description).slice(0, 1500) : null,
      start,
      end: isoToWallTime(node.endDate),
      ...locationOf(node.location),
      detailUrl: url,
      categoryNames: [],
      ...priceOf(node),
      cancelled: /EventCancelled/i.test(status),
      externalId: url,
      imageUrl: absolute(
        typeof image === 'string' ? image : isObject(image) ? textOf(image.url ?? image.contentUrl) : null,
        pageUrl,
      ),
      capacity: capacityOf(firstOf(node.maximumAttendeeCapacity)),
    })
  }
  return events
}

// --- Calendar feeds a page points at -----------------------------------------------------

/** Google Calendar's public iCal address for a calendar id. */
export const googleCalendarIcalUrl = (calendarId: string): string =>
  `https://calendar.google.com/calendar/ical/${encodeURIComponent(calendarId)}/public/basic.ics`

/**
 * iCal feeds a page itself offers as its calendar: an embedded Google Calendar (its calendar ids
 * turned into their public iCal addresses) and an explicit `<link rel="alternate" type="text/calendar">`.
 * Per-event "add to calendar" links don't count — each is one event, not the calendar.
 */
export function findCalendarFeeds(html: string, pageUrl: string): string[] {
  const root = parse(html)
  const feeds = new Set<string>()
  for (const iframe of root.querySelectorAll('iframe')) {
    const src = absolute(iframe.getAttribute('src') ?? iframe.getAttribute('data-src'), pageUrl)
    if (!src) continue
    const url = new URL(src)
    if (url.hostname !== 'calendar.google.com' || !url.pathname.includes('/embed')) continue
    for (const id of url.searchParams.getAll('src')) feeds.add(googleCalendarIcalUrl(id))
  }
  for (const link of root.querySelectorAll('link[type="text/calendar"]')) {
    const href = absolute(link.getAttribute('href'), pageUrl)
    if (href) feeds.add(href)
  }
  // "Přidat do kalendáře", "Export iCal", "Odebírat kalendář": a link to the obec's own .ics feed —
  // webcal:// is the same address over https. One event's .ics (an "add this event" link) is a feed
  // too, of one event, so only links that look like the whole calendar's are taken.
  for (const a of root.querySelectorAll('a[href]')) {
    const raw = (a.getAttribute('href') ?? '').trim()
    const href = absolute(raw.replace(/^webcal:\/\//i, 'https://'), pageUrl)
    if (!href) continue
    const text = `${a.text} ${a.getAttribute('title') ?? ''}`.toLowerCase()
    const isIcs =
      /\.ics(?:$|\?)|[?&](?:ical|ics|outlook-ical)=|\/ical\/?(?:$|\?)|\/feed\/ical/i.test(href) || /^webcal:/i.test(raw)
    const oneEvent =
      /(?:^|[^a-z])(?:event|akce|udalost)[-_/]?\d+|[?&](?:event|id)=\d+/i.test(href) &&
      !/odebír|všechn|celý|subscribe|export/.test(text)
    if (isIcs && !oneEvent) feeds.add(href)
  }
  return [...feeds]
}

// --- The event's main image ---------------------------------------------------------------

/** Not a poster: the site's logo, icons, avatars, sprites, smileys, flags, placeholders. */
const NOT_A_POSTER = /logo|icon|avatar|emoji|smiley|sprite|placeholder|spacer|blank|flag|loader|loading|banner-ad|\/ads?\//i
const IMAGE_FILE = /\.(?:jpe?g|png|webp)(?:$|\?)/i
/** Narrower or lower than this — a thumbnail or an icon, nothing to read on it. */
const MIN_POSTER_PX = 200

const largestOfSrcset = (srcset: string | undefined): string | null => {
  if (!srcset) return null
  let best: { url: string; width: number } | null = null
  for (const part of srcset.split(',')) {
    const [url, size] = part.trim().split(/\s+/)
    const width = Number.parseInt(size ?? '', 10) || 0
    if (url && (!best || width > best.width)) best = { url, width }
  }
  return best?.url ?? null
}

/** Where an <img> really points: a lazy loader's data-src, the largest of its srcset, or the full
 * size its lightbox link opens. */
function sourceOfImage(img: HTMLElement, pageUrl: string): string | null {
  const link = img.closest('a')?.getAttribute('href')
  if (link && IMAGE_FILE.test(link)) return absolute(link, pageUrl)
  const src =
    largestOfSrcset(img.getAttribute('data-srcset') ?? img.getAttribute('srcset')) ??
    img.getAttribute('data-src') ??
    img.getAttribute('data-lazy-src') ??
    img.getAttribute('data-orig-file') ??
    img.getAttribute('src')
  return src && !src.startsWith('data:') ? absolute(src, pageUrl) : null
}

const tooSmall = (img: HTMLElement): boolean => {
  const width = Number.parseInt(img.getAttribute('width') ?? '', 10)
  const height = Number.parseInt(img.getAttribute('height') ?? '', 10)
  return (width > 0 && width < MIN_POSTER_PX) || (height > 0 && height < MIN_POSTER_PX)
}

const looksLikePoster = (url: string, img?: HTMLElement): boolean =>
  !NOT_A_POSTER.test(url) &&
  !/\.(?:svg|gif)(?:$|\?)/i.test(url) &&
  !(img && (tooSmall(img) || NOT_A_POSTER.test(`${img.getAttribute('class') ?? ''} ${img.getAttribute('alt') ?? ''}`)))

/**
 * The main image of an event's own page — its poster or visual, where obce often put what the text
 * leaves out (the time, the place, the entry fee). The first real picture of the page's content (its
 * <article> or <main>), never the site's logo, an icon or a thumbnail; else what the page names as its
 * image for sharing (og:image), when that isn't the site's logo. Null when there's none.
 */
export function findMainImage(html: string, pageUrl: string): string | null {
  const root = parse(html, { comment: false })
  const shared = absolute(
    root.querySelector('meta[property="og:image"]')?.getAttribute('content') ??
      root.querySelector('meta[name="twitter:image"]')?.getAttribute('content'),
    pageUrl,
  )
  const content =
    root.querySelector('article') ??
    root.querySelector('main') ??
    root.querySelector('[role="main"]') ??
    root.querySelector('.entry-content, .post-content, .content, #content') ??
    root
  const pictures: string[] = []
  for (const img of content.querySelectorAll('img')) {
    if (img.closest('nav, header, footer, aside, form')) continue
    const url = sourceOfImage(img, pageUrl)
    if (url && looksLikePoster(url, img)) pictures.push(url)
  }
  // The shared image is the page's own when it's among its pictures too (WordPress's featured image).
  const fileOf = (url: string) =>
    new URL(url).pathname
      .split('/')
      .pop()!
      .replace(/-\d+x\d+(?=\.)/, '')
  const featured = shared ? pictures.find((p) => fileOf(p) === fileOf(shared)) : undefined
  if (featured) return featured
  if (pictures.length > 0) return pictures[0]
  return shared && looksLikePoster(shared) ? shared : null
}

// --- Page text for the AI ----------------------------------------------------------------

const SKIPPED = new Set(['script', 'style', 'noscript', 'svg', 'template', 'iframe', 'nav', 'head', 'form', 'select', 'button'])
const BLOCK = new Set([
  'p',
  'div',
  'section',
  'article',
  'header',
  'footer',
  'main',
  'aside',
  'li',
  'ul',
  'ol',
  'tr',
  'table',
  'br',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'dl',
  'dt',
  'dd',
  'figure',
  'figcaption',
  'time',
  'address',
  'blockquote',
  'hr',
])

/**
 * The page as plain text, the way a person reads it: menus, scripts and forms left out, one block per
 * line, and every link written after its text as `[url]` — so the AI can say which event a detail page
 * belongs to. `<time datetime>` keeps its machine-readable value too.
 */
export function htmlToText(html: string, pageUrl: string): string {
  const root = parse(html, { comment: false })
  const out: string[] = []

  const walk = (node: Node) => {
    if (node.nodeType === NodeType.TEXT_NODE) {
      out.push(node.textContent.replace(/\s+/g, ' '))
      return
    }
    if (node.nodeType !== NodeType.ELEMENT_NODE) return
    const element = node as HTMLElement
    const tag = element.rawTagName?.toLowerCase() ?? ''
    if (SKIPPED.has(tag) || element.getAttribute('role') === 'navigation' || element.getAttribute('aria-hidden') === 'true')
      return
    const block = BLOCK.has(tag)
    if (block) out.push('\n')
    if (tag === 'img') {
      const alt = element.getAttribute('alt')?.trim()
      if (alt) out.push(` ${alt} `)
      return
    }
    for (const child of element.childNodes) walk(child)
    if (tag === 'a') {
      const href = absolute(element.getAttribute('href'), pageUrl)
      if (href && href !== pageUrl && element.textContent.trim()) out.push(` [${href}]`)
    }
    if (tag === 'time') {
      const datetime = element.getAttribute('datetime')?.trim()
      if (datetime && !element.textContent.includes(datetime)) out.push(` (${datetime})`)
    }
    if (block) out.push('\n')
  }
  walk(root)

  return out
    .join('')
    .split('\n')
    .map((line) => line.replace(/[ \t ]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, IMPORT_LIMITS.aiTextMaxChars)
}

// --- RSS / Atom ----------------------------------------------------------------------------

export const looksLikeFeed = (text: string): boolean => /<(rss|feed|rdf:RDF)[\s>]/i.test(text.slice(0, 2000))

const tagContent = (xml: string, tag: string): string | null => {
  const match = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'))
  if (!match) return null
  return match[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').trim()
}

/** A feed's items as text for the AI — a calendar feed's publication date isn't the event's date,
 * so the AI reads the date out of each item's own words. */
export function feedToText(xml: string, feedUrl: string): string {
  const items = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) ?? []
  return items
    .map((item) => {
      const title = tagContent(item, 'title')
      const linkText = tagContent(item, 'link')
      const linkHref = item.match(/<link[^>]+href=["']([^"']+)["']/i)?.[1]
      const link = absolute(linkText || linkHref, feedUrl)
      const body = tagContent(item, 'description') ?? tagContent(item, 'summary') ?? tagContent(item, 'content') ?? ''
      return [title && stripTags(title), body && stripTags(body), link && `[${link}]`].filter(Boolean).join('\n')
    })
    .filter(Boolean)
    .join('\n\n')
    .slice(0, IMPORT_LIMITS.aiTextMaxChars)
}

// --- schema.org Event (Microdata) -----------------------------------------------------------

/** The value of a Microdata property: its machine-readable attribute where it has one, else its text. */
function itempropValue(element: HTMLElement): string | null {
  const value = element.getAttribute('content') ?? element.getAttribute('datetime') ?? element.textContent
  return value?.replace(/\s+/g, ' ').trim() || null
}

/** The properties of one itemscope — not those of the items nested in it. */
function ownProps(scope: HTMLElement): Map<string, HTMLElement[]> {
  const props = new Map<string, HTMLElement[]>()
  const walk = (element: HTMLElement) => {
    for (const child of element.childNodes) {
      if (child.nodeType !== NodeType.ELEMENT_NODE) continue
      const el = child as HTMLElement
      const names = (el.getAttribute('itemprop') ?? '').split(/\s+/).filter(Boolean)
      for (const name of names) props.set(name, [...(props.get(name) ?? []), el])
      if (!el.hasAttribute('itemscope')) walk(el)
    }
  }
  walk(scope)
  return props
}

/** schema.org Events a page declares in Microdata (itemscope / itemprop) — no AI needed. */
export function extractMicrodataEvents(html: string, pageUrl: string): ExtractedEvent[] {
  const root = parse(html, { comment: false })
  const events: ExtractedEvent[] = []
  for (const scope of root.querySelectorAll('[itemscope][itemtype]')) {
    const type = scope.getAttribute('itemtype') ?? ''
    // The type is a URL — the schema.org vocabulary itself, not just any host that mentions it.
    const types = type.split(/\s+/)
    if (!types.some((t) => /^https?:\/\/schema\.org\/(\w*Event|Festival)$/i.test(t))) continue
    const props = ownProps(scope)
    const first = (name: string) => {
      const el = props.get(name)?.[0]
      return el ? itempropValue(el) : null
    }
    const title = first('name')
    const start = isoToWallTime(first('startDate'))
    if (!title || !start) continue
    let location: Pick<ExtractedEvent, 'locationName' | 'address' | 'lat' | 'lng'> = {
      locationName: null,
      address: null,
      lat: null,
      lng: null,
    }
    const place = props.get('location')?.[0]
    if (place?.hasAttribute('itemscope')) {
      const p = ownProps(place)
      const placeName = p.get('name')?.[0]
      const addressEl = p.get('address')?.[0]
      const address = addressEl
        ? addressEl.hasAttribute('itemscope')
          ? ['streetAddress', 'addressLocality']
              .map((n) => ownProps(addressEl).get(n)?.[0])
              .filter((e): e is HTMLElement => Boolean(e))
              .map((e) => itempropValue(e))
              .filter(Boolean)
              .join(', ')
          : itempropValue(addressEl)
        : null
      location = {
        locationName: placeName ? itempropValue(placeName) : null,
        address: address || null,
        lat: null,
        lng: null,
      }
    } else if (place) {
      location = { locationName: itempropValue(place), address: null, lat: null, lng: null }
    }
    const urlEl = props.get('url')?.[0]
    const url = urlEl ? absolute(urlEl.getAttribute('href') ?? urlEl.getAttribute('content'), pageUrl) : null
    const description = first('description')
    const status = first('eventStatus') ?? ''
    const imageEl = props.get('image')?.[0]
    const image = imageEl
      ? absolute(imageEl.getAttribute('src') ?? imageEl.getAttribute('content') ?? imageEl.getAttribute('href'), pageUrl)
      : null
    events.push({
      title: title.slice(0, 200),
      description: description ? description.slice(0, 1500) : null,
      start,
      end: isoToWallTime(first('endDate')),
      ...location,
      detailUrl: url,
      categoryNames: [],
      isPaid: null,
      priceCzk: null,
      cancelled: /EventCancelled/i.test(status),
      externalId: url,
      imageUrl: image,
      capacity: capacityOf(first('maximumAttendeeCapacity')),
    })
  }
  return events
}

// --- RSS items that carry the event's own dates ---------------------------------------------

/** The event dates an item states in a machine-readable way: the RSS 1.0 Event module
 * (ev:startdate), xCal (xcal:dtstart), or a calendar plugin's own (event:startdate). */
const FEED_START = ['ev:startdate', 'xcal:dtstart', 'event:startdate', 'ical:dtstart', 'ev:startDate']
const FEED_END = ['ev:enddate', 'xcal:dtend', 'event:enddate', 'ical:dtend', 'ev:endDate']
const FEED_PLACE = ['ev:location', 'xcal:location', 'event:location', 'ical:location']

const escapeTag = (tag: string) => tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const firstTag = (item: string, tags: string[]) => {
  for (const tag of tags) {
    const value = tagContent(item, escapeTag(tag))
    if (value) return value
  }
  return null
}

/** An xCal / iCal basic date ("20261120T180000", "20261120") as ISO — anything else as it is. */
const basicToIso = (value: string): string => {
  const m = value.trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/)
  if (!m) return value.trim()
  return m[4] ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}${m[7] ? ':00Z' : ''}` : `${m[1]}-${m[2]}-${m[3]}`
}

/**
 * A feed's items as events when each states its own start in a machine-readable way (see FEED_START)
 * — read with no AI. Empty when the feed doesn't: its items are then read by the AI as before.
 */
export function feedEvents(xml: string, feedUrl: string): ExtractedEvent[] {
  const items = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) ?? []
  const events: ExtractedEvent[] = []
  for (const item of items) {
    const rawStart = firstTag(item, FEED_START)
    const start = rawStart ? isoToWallTime(basicToIso(stripTags(rawStart))) : null
    const title = tagContent(item, 'title')
    if (!start || !title) continue
    const rawEnd = firstTag(item, FEED_END)
    const linkText = tagContent(item, 'link')
    const linkHref = item.match(/<link[^>]+href=["']([^"']+)["']/i)?.[1]
    const link = absolute(linkText || linkHref, feedUrl)
    const body = tagContent(item, 'description') ?? tagContent(item, 'summary') ?? null
    const place = firstTag(item, FEED_PLACE)
    const guid = tagContent(item, 'guid') ?? tagContent(item, 'id')
    events.push({
      title: stripTags(title).slice(0, 200),
      description: body ? stripTags(body).slice(0, 1500) || null : null,
      start,
      end: rawEnd ? isoToWallTime(basicToIso(stripTags(rawEnd))) : null,
      locationName: place ? stripTags(place) || null : null,
      address: null,
      detailUrl: link,
      categoryNames: [],
      isPaid: null,
      priceCzk: null,
      cancelled: false,
      externalId: guid ? stripTags(guid) : link,
    })
  }
  return events
}
