import type { Payload, Where } from 'payload'
import { scrapingLimitsOf } from '@/lib/billing/scraping'
import { scrapingRunsUsageOf } from '@/lib/billing/scraping-runs'

import { pragueDateKey } from '@/lib/date'
import { logger, serializeError } from '@/lib/logger'
import { relationNumber } from '@/lib/relations'
import type { EventImportCandidate } from '@/payload-types'

import {
  extractEventDetailsWithAi,
  extractEventsWithAi,
  extractPosterDetailsWithAi,
  ImportAiError,
  suggestAdapterWithAi,
  isAiConfigured,
  MAX_KNOWN_EVENTS,
  type AiContext,
  type AiInput,
} from './ai'
import {
  accessibilityTagsOf,
  capacityOf,
  IMPORT_LIMITS,
  type ExtractedEvent,
  type ImportOrigin,
  type ImportWarning,
} from './contracts'
import { saveEventImage } from './images'
import { createPageRenderer, type RenderedPage, type RenderOptions } from './browser'
import {
  assertRobotsAllow,
  decodeBody,
  fetchPublic,
  sniffFileType,
  type FetchedResource,
  type HttpValidators,
  type RobotsCache,
} from './fetch'
import { geocodeWithNominatim, locateEvent, type GeocodeFn, type MunicipalityArea, type Point } from './geocode'
import {
  extractJsonLdEvents,
  extractMicrodataEvents,
  feedEvents,
  feedToText,
  findCalendarFeeds,
  findMainImage,
  htmlToText,
  looksLikeFeed,
} from './html'
import {
  ADAPTER_MIN_EVENTS,
  adapterResultSane,
  asAdapter,
  htmlSkeleton,
  runAdapterOn,
  validateAdapter,
  type SourceAdapter,
} from './adapter'
import { mainContentText, needsBrowser, rendersInBrowser, THIN_PAGE_CHARS } from './content'
import { looksLikeWordPress, readTribeEvents } from './wordpress'
import { looksLikeIcal, parseIcal } from './ical'
import {
  contentHash,
  eventLinesOf,
  externalKeyOf,
  locationTextOf,
  normalizeText,
  similarTitles,
  sourceRefOf,
  withoutContacts,
} from './normalize'
import { eventsFromApiData } from './api-events'
import { loadPoster } from './poster'
import { markMissing, syncTakenOver, type SyncPair } from './sync'
import { addDays, instantToPragueWallTime, pragueToday, pragueWallTimeToIso } from './time'
import { servicesHeld } from '@/lib/billing/status'

/**
 * From an input to candidates the obec's admin approves (docs/import-akci-z-webu.md):
 * 1. readUrl — what an address holds: an iCal feed, a page that embeds a Google Calendar or declares
 *    schema.org Events (no AI needed for either), or a page, feed, PDF or image the AI reads — skipped
 *    when the page hasn't changed since the last pass;
 * 2. storeCandidates — upcoming events only, each matched against what's already known about it (the
 *    same key, or a similar name on the same day), completed from its own page where the list left the
 *    place or time out, pinned on the map inside the obec's area, checked against the obec's events
 *    for a duplicate, and saved with whatever still needs the admin's attention.
 * Everything the outside world provides comes in through `deps`, so tests run it without network.
 */

export type ImportDeps = {
  fetchUrl: (
    url: string,
    /** `ignoreRobots`: the site's operator let us in past its robots.txt (waiveRobotsFor). */
    options?: { validators?: HttpValidators | null; ignoreRobots?: boolean },
  ) => Promise<FetchedResource>
  extractWithAi: (input: AiInput, context: AiContext) => Promise<ExtractedEvent[]>
  extractDetailsWithAi: typeof extractEventDetailsWithAi
  /** The stronger model reading an event page's main image (its poster). Absent: never read. */
  extractPosterWithAi?: typeof extractPosterDetailsWithAi
  /** Selectors for a source's learned adapter (lib/import/adapter). Absent: none is learned. */
  suggestAdapterWithAi?: typeof suggestAdapterWithAi
  /** A page as a browser shows it (lib/import/browser) — null, or absent, where there's no browser:
   * the page is read as the server sends it. */
  renderPage?: (url: string, options?: RenderOptions) => Promise<RenderedPage[] | null>
  /** Lets go of what the deps hold (the browser) — called once the job is done. */
  release?: () => Promise<void>
  aiAvailable: () => boolean
  geocode: GeocodeFn
  now: () => Date
}

/** The real world: the public internet (robots.txt respected), Claude and Nominatim. */
export function defaultImportDeps(): ImportDeps {
  const robots: RobotsCache = new Map()
  const renderer = createPageRenderer({ checkRobots: (url) => assertRobotsAllow(url, robots) })
  return {
    renderPage: renderer.render,
    release: renderer.close,
    extractPosterWithAi: extractPosterDetailsWithAi,
    suggestAdapterWithAi,
    fetchUrl: async (url, options) => {
      if (!options?.ignoreRobots) await assertRobotsAllow(url, robots)
      return fetchPublic(url, {
        ...options,
        // Where a redirect leads keeps its robots.txt too — the waiver covers the source's own site.
        beforeRedirect: async (target) => {
          if (options?.ignoreRobots && siteOf(target) === siteOf(url)) return
          await assertRobotsAllow(target, robots)
        },
      })
    },
    extractWithAi: extractEventsWithAi,
    extractDetailsWithAi: extractEventDetailsWithAi,
    aiAvailable: isAiConfigured,
    geocode: geocodeWithNominatim,
    now: () => new Date(),
  }
}

const siteOf = (url: string) => new URL(url).hostname.toLowerCase().replace(/^www\./, '')

/** Whether `url` is on the same site as `base` — the same host, or one's subdomain of the other
 * (kultura.obec.cz under obec.cz). */
export function isSameSite(url: string, base: string): boolean {
  try {
    const a = siteOf(url)
    const b = siteOf(base)
    return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`)
  } catch {
    return false
  }
}

/** An event's own page counts only on the site it was read from — what the AI read off a page, and
 * what a calendar or schema.org says alike. A page can say anything: a link elsewhere would be
 * fetched by us (and read with the AI) and shown as the event's source. */
const keepOwnLinks = (events: ExtractedEvent[], pageUrl: string): ExtractedEvent[] =>
  events.map((e) => (e.detailUrl && !isSameSite(e.detailUrl, pageUrl) ? { ...e, detailUrl: null } : e))

/** `deps` reading the site of `sourceUrl` past its robots.txt — the obec runs that web and said so
 * (EventSources.ignoreRobots). Its detail pages and embedded calendars too; any other site keeps
 * its own robots.txt. */
export function waiveRobotsFor(deps: ImportDeps, sourceUrl: string): ImportDeps {
  const site = siteOf(sourceUrl)
  return {
    ...deps,
    fetchUrl: (url, options) => deps.fetchUrl(url, { ...options, ignoreRobots: siteOf(url) === site }),
    ...(deps.renderPage
      ? {
          renderPage: (url: string, options?: RenderOptions) =>
            deps.renderPage!(url, { ...options, ignoreRobots: siteOf(url) === site }),
        }
      : {}),
  }
}

export type SourceFormat =
  'ical' | 'jsonld' | 'microdata' | 'wordpress' | 'feed_dated' | 'api' | 'adapter' | 'html' | 'feed' | 'pdf' | 'image'

/** Formats read with no AI at all — exact, and free for the obec (not one of its reads). */
export const FREE_FORMATS = new Set<SourceFormat>(['ical', 'jsonld', 'microdata', 'wordpress', 'feed_dated', 'api', 'adapter'])

export type ReadResult = {
  events: ExtractedEvent[]
  format: SourceFormat
  /** Fingerprint of what was read — the next pass skips the AI when it's the same. */
  contentHash: string
  /** The same as last time: nothing was extracted, nothing needs to be. */
  unchanged: boolean
  /** What the server identifies this version by — asked back next time (fetch HttpValidators). */
  validators: HttpValidators | null
  /** The source's learned adapter (lib/import/adapter): `used` — it read the page; `failed` — it
   * found nothing believable and the AI read the page instead; `learned` — new selectors that checked
   * out against the AI's read (in `learned`); `rejected` — new ones were asked for and didn't. */
  adapter?: { used?: boolean; failed?: boolean; learned?: SourceAdapter | null }
}

/** Formats the AI reads — the ones worth asking the server whether anything changed at all. A
 * calendar or schema.org page costs nothing to read, and its page staying the same says nothing
 * about the Google Calendar it embeds. */
const AI_FORMATS = new Set<SourceFormat>(['html', 'feed', 'pdf', 'image', 'adapter'])

export class ImportReadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImportReadError'
  }
}

const requireAi = (deps: ImportDeps) => {
  if (!deps.aiAvailable()) {
    throw new ImportAiError('Tenhle zdroj nemá kalendář ve strojově čitelné podobě a AI čtení není zapnuté.', 'not_configured')
  }
}

/** What the address holds, as events (see the module comment). A page the AI read last time is
 * asked for only if it changed (`previous.validators`) — the server answering it didn't, nothing is
 * downloaded at all. */
export async function readUrl(
  url: string,
  {
    previousHash,
    aiContext,
    previous,
    adapter,
    learnAdapter = false,
  }: {
    previousHash?: string | null
    aiContext: AiContext
    previous?: { format?: SourceFormat | null; validators?: HttpValidators | null }
    /** The source's learned adapter — tried before the AI (lib/import/adapter). */
    adapter?: unknown
    /** Ask for a new adapter after an AI read of the page (the source has none that works). */
    learnAdapter?: boolean
  },
  deps: ImportDeps,
): Promise<ReadResult> {
  const lastFormat = previous?.format ?? null
  const ask = previousHash && lastFormat && AI_FORMATS.has(lastFormat) && previous?.validators ? previous.validators : null
  const resource = await deps.fetchUrl(url, ask ? { validators: ask } : undefined)
  if (resource.notModified && ask && lastFormat && previousHash) {
    return {
      events: [],
      format: lastFormat,
      contentHash: previousHash,
      unchanged: true,
      validators: resource.validators ?? ask,
    }
  }
  const read = await readResource(resource, { previousHash, aiContext, adapter: asAdapter(adapter), learnAdapter }, deps)
  return { ...read, validators: resource.validators ?? null }
}

/** `url` through the browser — null when there's none, or it couldn't show the page (the page is then
 * read as the server sends it: a browser failing is never the source's fault). */
async function renderPage(url: string, options: RenderOptions, deps: ImportDeps): Promise<RenderedPage[] | null> {
  if (!deps.renderPage) return null
  try {
    const pages = await deps.renderPage(url, options)
    return pages && pages.length > 0 ? pages : null
  } catch (error) {
    logger.info('Page not rendered — read as sent', {
      event: 'import.render_failed',
      url,
      ...serializeError(error),
    })
    return null
  }
}

/** A calendar that doesn't parse is the source's fault — said to its owner, not retried. */
function readIcal(text: string, now: Date, until?: string): ExtractedEvent[] {
  try {
    return parseIcal(text, now, until)
  } catch {
    throw new ImportReadError('Kalendář iCal na téhle adrese nejde přečíst.')
  }
}

/**
 * New selectors for the source's adapter, written by the AI after it read `pages` (giving `events`)
 * and checked against that read — null when the AI saw no repeated structure or they didn't check
 * out. Never fails the read: the events are there already.
 */
async function learnAdapterFrom(
  pages: { url: string; html: string }[],
  events: ExtractedEvent[],
  { rendered, until }: { rendered: boolean; until?: string },
  deps: ImportDeps,
): Promise<SourceAdapter | null> {
  try {
    const selectors = await deps.suggestAdapterWithAi!(htmlSkeleton(pages[0].html), events, {})
    if (!selectors) return null
    const adapter = asAdapter({ version: 1, ...selectors, rendered })
    if (!adapter) return null
    const check = validateAdapter(pages, adapter, events, { now: deps.now(), until })
    logger.info('Import adapter checked', {
      event: 'import.adapter_checked',
      url: pages[0].url,
      ok: check.ok,
      recall: check.recall,
      precision: check.precision,
      found: check.found,
    })
    return check.ok ? adapter : null
  } catch (error) {
    logger.info('Import adapter not learned', {
      event: 'import.adapter_not_learned',
      url: pages[0].url,
      ...serializeError(error),
    })
    return null
  }
}

async function readResource(
  resource: FetchedResource,
  {
    previousHash,
    aiContext,
    adapter = null,
    learnAdapter = false,
  }: { previousHash?: string | null; aiContext: AiContext; adapter?: SourceAdapter | null; learnAdapter?: boolean },
  deps: ImportDeps,
): Promise<Omit<ReadResult, 'validators'>> {
  // By its bytes — a server sending its PDF as application/octet-stream would otherwise have it read
  // as a page, and binary noise sent to the AI.
  const mimeType = sniffFileType(resource.body)

  if (mimeType) {
    const hash = contentHash(resource.body)
    const format = mimeType === 'application/pdf' ? 'pdf' : 'image'
    if (hash === previousHash) return { events: [], format, contentHash: hash, unchanged: true }
    requireAi(deps)
    const fileName = decodeURIComponent(new URL(resource.url).pathname.split('/').pop() || 'soubor')
    const events = await deps.extractWithAi({ kind: 'file', data: resource.body, mimeType, fileName }, aiContext)
    return { events: keepOwnLinks(events, resource.url), format, contentHash: hash, unchanged: false }
  }

  const text = decodeBody(resource)
  if (looksLikeIcal(text)) {
    return {
      events: keepOwnLinks(readIcal(text, deps.now(), aiContext.until), resource.url),
      format: 'ical',
      contentHash: contentHash(text),
      unchanged: false,
    }
  }

  if (looksLikeFeed(text) && !/<html[\s>]/i.test(text.slice(0, 1000))) {
    // Items stating their own dates in a machine-readable way (ev:, xCal) — no AI needed.
    const dated = feedEvents(text, resource.url)
    if (dated.length > 0) {
      return {
        events: keepOwnLinks(dated, resource.url),
        format: 'feed_dated',
        contentHash: contentHash(text),
        unchanged: false,
      }
    }
    const feedText = feedToText(text, resource.url)
    const hash = contentHash(eventLinesOf(feedText) || feedText)
    if (hash === previousHash) return { events: [], format: 'feed', contentHash: hash, unchanged: true }
    if (!feedText.trim()) return { events: [], format: 'feed', contentHash: hash, unchanged: false }
    requireAi(deps)
    const events = await deps.extractWithAi({ kind: 'text', text: feedText, sourceUrl: resource.url }, aiContext)
    return {
      events: keepOwnLinks(events, resource.url),
      format: 'feed',
      contentHash: hash,
      unchanged: false,
    }
  }

  // The page's own calendar feed, when it has one — exact, and nothing to pay for.
  const feeds = findCalendarFeeds(text, resource.url).slice(0, 3)
  const fromFeeds: ExtractedEvent[] = []
  let feedRead = false
  for (const feed of feeds) {
    try {
      const calendar = decodeBody(await deps.fetchUrl(feed))
      if (!looksLikeIcal(calendar)) continue
      fromFeeds.push(...parseIcal(calendar, deps.now(), aiContext.until))
      feedRead = true
    } catch (error) {
      logger.info('Embedded calendar not readable', {
        event: 'import.feed_unreadable',
        feed,
        ...serializeError(error),
      })
    }
  }
  if (feedRead)
    return {
      events: keepOwnLinks(fromFeeds, resource.url),
      format: 'ical',
      contentHash: contentHash(text),
      unchanged: false,
    }

  const declared = extractJsonLdEvents(text, resource.url)
  if (declared.length > 0)
    return {
      events: keepOwnLinks(declared, resource.url),
      format: 'jsonld',
      contentHash: contentHash(text),
      unchanged: false,
    }

  const microdata = extractMicrodataEvents(text, resource.url)
  if (microdata.length > 0)
    return {
      events: keepOwnLinks(microdata, resource.url),
      format: 'microdata',
      contentHash: contentHash(text),
      unchanged: false,
    }

  // A WordPress web with The Events Calendar: its calendar as JSON, on its own site (lib/import/wordpress).
  if (looksLikeWordPress(text)) {
    const tribe = await readTribeEvents(resource.url, { from: pragueToday(deps.now()), until: aiContext.until }, (url) =>
      deps.fetchUrl(url),
    ).catch(() => null)
    if (tribe && tribe.length > 0) {
      const hash = contentHash(JSON.stringify(tribe))
      return { events: keepOwnLinks(tribe, resource.url), format: 'wordpress', contentHash: hash, unchanged: false }
    }
  }

  // As the server sent it, first — the browser only when the page needs one: a script fills it in,
  // there's next to nothing on it, or its list goes on ("Načíst další", further pages). Then as a
  // person sees it: scrolled to its end, "Načíst další" clicked, its further pages followed
  // (lib/import/browser). Where there's no browser, as the server sent it.
  const staticText = mainContentText(text, resource.url, { list: true })
  const rendered =
    needsBrowser(text, staticText) || adapter?.rendered
      ? await renderPage(resource.url, { expand: true, until: aiContext.until }, deps)
      : null
  // The calendar the page loaded from its own API, when it has one — exact, and nothing to pay.
  const fromApi = rendered?.[0]?.data
    ? eventsFromApiData(rendered[0].data, { from: pragueToday(deps.now()), until: aiContext.until })
    : []
  if (fromApi.length > 0) {
    const hash = contentHash(JSON.stringify(fromApi))
    if (hash === previousHash) return { events: [], format: 'api', contentHash: hash, unchanged: true }
    return { events: keepOwnLinks(fromApi, resource.url), format: 'api', contentHash: hash, unchanged: false }
  }
  const pages = rendered ?? [{ url: resource.url, html: text }]

  // The source's learned adapter: its selectors read the list with no AI (lib/import/adapter). What it
  // finds has to look believable — else the AI reads the page and new selectors are learned.
  let adapterFailed = false
  if (adapter) {
    let found: ExtractedEvent[] = []
    try {
      found = runAdapterOn(pages, adapter, deps.now())
    } catch {
      found = []
    }
    if (adapterResultSane(found)) {
      const hash = contentHash(JSON.stringify(found))
      const read = { format: 'adapter' as const, contentHash: hash, adapter: { used: true } }
      if (hash === previousHash) return { ...read, events: [], unchanged: true }
      return { ...read, events: keepOwnLinks(found, resource.url), unchanged: false }
    }
    adapterFailed = true
    logger.info('Import adapter found nothing believable — read by the AI', {
      event: 'import.adapter_failed',
      url: resource.url,
      found: found.length,
    })
  }

  // Only the page's main content goes to the AI (lib/import/content) — its menus and sidebars cost
  // tokens and say nothing about the events.
  const pageText = rendered
    ? rendered
        .map(
          (p, i) =>
            (i === 0 ? '' : `\n\n--- Další stránka seznamu: ${p.url} ---\n\n`) + mainContentText(p.html, p.url, { list: true }),
        )
        .join('')
        .slice(0, IMPORT_LIMITS.aiTextMaxChars)
    : staticText
  const datedLines = eventLinesOf(pageText)
  // A page that fills its calendar in the browser (knockout, Vue, Angular…) holds only the empty
  // template — not a date on it. Read as it is, it'd be "0 events" every night, at the AI's price.
  if (!datedLines && !rendered && rendersInBrowser(text)) {
    throw new ImportReadError(
      'Stránka načítá akce až v prohlížeči (JavaScriptem), takže je import nevidí. Zkuste adresu, kde je program přímo v textu stránky (třeba program kulturního domu), nebo kalendář iCal.',
    )
  }
  // Only what says when events are decides whether the AI reads the page again (eventLinesOf).
  const hash = contentHash(datedLines || pageText)
  const adapterState = adapterFailed ? { adapter: { failed: true } } : {}
  // A failed adapter's page is read again even when its dated lines are as they were — the adapter's
  // own fingerprint was the last one kept, not the text's.
  if (hash === previousHash && !adapterFailed) return { events: [], format: 'html', contentHash: hash, unchanged: true }
  if (!pageText.trim()) return { events: [], format: 'html', contentHash: hash, unchanged: false, ...adapterState }
  requireAi(deps)
  const events = await deps.extractWithAi({ kind: 'text', text: pageText, sourceUrl: resource.url }, aiContext)
  // The page read by the AI: selectors to read it without it next time (lib/import/adapter).
  let learned: SourceAdapter | null | undefined
  if ((learnAdapter || adapterFailed) && deps.suggestAdapterWithAi && events.length >= ADAPTER_MIN_EVENTS) {
    learned = await learnAdapterFrom(pages, events, { rendered: Boolean(rendered), until: aiContext.until }, deps)
  }
  return {
    events: keepOwnLinks(events, resource.url),
    format: 'html',
    contentHash: hash,
    unchanged: false,
    ...(adapterFailed || learned !== undefined ? { adapter: { failed: adapterFailed, learned } } : {}),
  }
}

export type StoreInput = {
  municipality: MunicipalityArea & { id: number }
  events: ExtractedEvent[]
  origin: ImportOrigin
  originLabel: string | null
  sourceId: number | null
  requestedBy: number | null
  /** An organizer's import — the candidates are their organization's, not the obec's (access/import). */
  organizationId?: number | null
  /** The last day events are taken up to — a source's window (IMPORT_LIMITS.sourceWindowDays).
   * Unset: IMPORT_LIMITS.horizonDays. */
  until?: string
  /** The weekly or a hand-started pass — taken-over events are checked on their own pages too. */
  fullPass?: boolean
  /** Read the main image (poster) of the detail pages opened for new and incomplete events
   * (IMPORT_LIMITS.postersPerRun) — off once the source's AI went over its month's budget. */
  readPosters?: boolean
  /** What the source was read as — a calendar's titles are exact enough to sync (lib/import/sync). */
  format?: SourceFormat
}

export type StoreResult = {
  created: number
  updated: number
  createdIds: number[]
  /** Taken-over events changed after their source (lib/import/sync). */
  synced: number
  /** Taken-over events with something new for their owner to look at. */
  needsReview: number
}

const DAY_MS = 24 * 60 * 60 * 1000

const DETERMINISTIC_FORMATS = new Set<SourceFormat>(['ical', 'jsonld', 'microdata', 'wordpress', 'feed_dated', 'adapter'])

const LOCATION_WARNINGS: ImportWarning[] = ['location_missing', 'location_not_found', 'outside_radius']

/** The instants a candidate keeps — or null when it's no longer ahead. */
function timesOf(event: ExtractedEvent, now: Date): { startsAt: string; endsAt: string | null } | null {
  const startsAt = pragueWallTimeToIso(event.start.date, event.start.time)
  if (new Date(startsAt).getTime() <= now.getTime()) return null
  let endsAt: string | null = null
  if (event.end) {
    const multiDay = event.end.date > event.start.date
    if (event.end.time || multiDay) {
      const candidate = pragueWallTimeToIso(event.end.date, event.end.time ?? '23:59')
      if (new Date(candidate).getTime() > new Date(startsAt).getTime()) endsAt = candidate
    }
  }
  return { startsAt, endsAt }
}

/** An event the calendar links to a page of its own: that page is read — it says what the list
 * only names (the street address, the end, the program, who organizes it, the entry fee). */
/** An event read before (`alreadyRead`) isn't opened again — its page and poster were read then. */
const worthOpening = (event: ExtractedEvent): boolean => Boolean(event.detailUrl) && !event.alreadyRead

/**
 * Whether a new event's own page is opened: whenever anything the event form (Events) asks for isn't
 * filled in by the import already — the picture, the name, a category, the description, the place, the
 * start time (and the end of one over several days), the accessibility of the place, the capacity, the
 * entry fee. No source gives the picture, the accessibility or the capacity on its list, so in practice
 * every new event with a page of its own has it opened (within IMPORT_LIMITS.detailPagesPerRun).
 */
const lacksDetails = (event: ExtractedEvent): boolean =>
  !event.imageUrl ||
  !event.title.trim() ||
  event.categoryNames.length === 0 ||
  !event.description ||
  !locationTextOf(event) ||
  !event.start.time ||
  (event.end !== null && event.end.date > event.start.date && !event.end.time) ||
  !event.accessibilityTags?.length ||
  !event.capacity ||
  event.isPaid === null ||
  (event.isPaid === true && event.priceCzk === null)

/** The fuller of two descriptions — the list's one line or the event page's own words. */
const fuller = (a: string | null, b: string | null): string | null => (!a ? b : !b ? a : b.length > a.length ? b : a)

/** The posters one run may still have read — null where none are (a pass checking taken-over
 * events, a source over its month's AI budget). */
export type PosterBudget = { left: number } | null

/** `event` with the gaps filled from `details`: what's already known stays, the fuller description
 * wins. */
const withDetails = (
  event: ExtractedEvent,
  details: Pick<ExtractedEvent, 'locationName' | 'address' | 'description' | 'isPaid' | 'priceCzk'> & {
    startTime: string | null
    endTime: string | null
    accessibilityTags?: string[] | null
    capacity?: number | null
    imageUrl?: string | null
  },
): ExtractedEvent => ({
  ...event,
  locationName: event.locationName ?? details.locationName,
  address: event.address ?? details.address,
  start: { date: event.start.date, time: event.start.time ?? details.startTime },
  end: event.end ?? (details.endTime ? { date: event.start.date, time: details.endTime } : null),
  description: fuller(event.description, details.description),
  isPaid: event.isPaid ?? details.isPaid,
  priceCzk: event.priceCzk ?? details.priceCzk,
  accessibilityTags: event.accessibilityTags?.length ? event.accessibilityTags : (details.accessibilityTags ?? null),
  capacity: event.capacity ?? details.capacity ?? null,
  imageUrl: event.imageUrl ?? details.imageUrl ?? null,
})

/** Event pages read at the same time — a few, not to knock on one small web too hard. */
const DETAIL_CONCURRENCY = 3

/** What the event's own page adds to the list — the place and its address, the time and the end,
 * what the event is and who runs it, the entry fee: its schema.org Event when it declares one, the AI
 * otherwise; then its main image (the poster, where obce often put exactly that), read by the
 * stronger model while the run's `posters` last. What the list stated stays (the page fills gaps;
 * its description wins when it says more). Best effort; the candidate keeps its warning if the page
 * can't be read. */
async function completeFromDetailPage(
  event: ExtractedEvent,
  municipalityName: string,
  deps: ImportDeps,
  posters: PosterBudget = null,
): Promise<ExtractedEvent> {
  let html: string
  let pageUrl: string
  try {
    const resource = await deps.fetchUrl(event.detailUrl!)
    html = decodeBody(resource)
    pageUrl = resource.url
    // Filled in by a script (or next to nothing as sent): as the browser shows it, where there's one.
    if (rendersInBrowser(html) || htmlToText(html, pageUrl).length < THIN_PAGE_CHARS) {
      const rendered = await renderPage(pageUrl, { expand: false }, deps)
      if (rendered) ({ html, url: pageUrl } = rendered[0])
    }
  } catch (error) {
    logger.info('Event detail page not read', {
      event: 'import.detail_unreadable',
      url: event.detailUrl,
      ...serializeError(error),
    })
    return event
  }

  let completed = event
  try {
    const declared = [...extractJsonLdEvents(html, pageUrl), ...extractMicrodataEvents(html, pageUrl)].find(
      (d) => d.start.date === event.start.date,
    )
    if (declared) {
      completed = withDetails(
        { ...event, lat: event.lat ?? declared.lat, lng: event.lng ?? declared.lng },
        { ...declared, startTime: declared.start.time, endTime: declared.end?.time ?? null },
      )
      // Structured data rarely says how accessible the place is or how many can come — the AI reads
      // the page for what's still missing of that.
      if (deps.aiAvailable() && (!completed.accessibilityTags?.length || !completed.capacity)) {
        const details = await deps.extractDetailsWithAi(mainContentText(html, pageUrl), completed, { municipalityName })
        completed = withDetails(completed, {
          ...details,
          locationName: null,
          address: null,
          description: null,
          startTime: null,
          endTime: null,
          isPaid: null,
          priceCzk: null,
        })
      }
      if (!completed.end && declared.end) completed = { ...completed, end: declared.end }
    } else if (deps.aiAvailable()) {
      // The event's own text, not the site's menus and the boxes of other events around it.
      const details = await deps.extractDetailsWithAi(mainContentText(html, pageUrl), event, {
        municipalityName,
      })
      completed = withDetails(event, details)
    }
  } catch (error) {
    logger.info('Event detail page not read', {
      event: 'import.detail_unreadable',
      url: event.detailUrl,
      ...serializeError(error),
    })
  }

  // The page's main picture (its poster, most often) becomes the event's — saved by storeCandidates.
  const mainImage = findMainImage(html, pageUrl)
  if (!completed.imageUrl && mainImage) completed = { ...completed, imageUrl: mainImage }

  // The poster only for what the page's text still left out — the start time or the place: the
  // stronger model's read is the run's priciest part.
  const stillMissing = !completed.start.time || !locationTextOf(completed)
  const posterUrl =
    stillMissing && posters && posters.left > 0 && deps.extractPosterWithAi && deps.aiAvailable() ? mainImage : null
  if (!posterUrl) return completed
  // Taken before the picture is fetched — several pages are read at once (storeCandidates) — and
  // given back when it turns out not to be one worth reading.
  posters!.left--
  let reserved = true
  try {
    const poster = await loadPoster(posterUrl, (url) => deps.fetchUrl(url))
    if (!poster) return completed
    reserved = false
    const details = await deps.extractPosterWithAi!(poster, completed, { municipalityName })
    return withDetails(completed, details)
  } catch (error) {
    logger.info('Event poster not read', {
      event: 'import.poster_unreadable',
      url: posterUrl,
      ...serializeError(error),
    })
    return completed
  } finally {
    if (reserved) posters!.left++
  }
}

type Known = Pick<
  EventImportCandidate,
  | 'id'
  | 'source'
  | 'externalKey'
  | 'sourceRef'
  | 'status'
  | 'title'
  | 'description'
  | 'image'
  | 'accessibilityTags'
  | 'capacity'
  | 'startsAt'
  | 'endsAt'
  | 'timeKnown'
  | 'locationText'
  | 'lat'
  | 'lng'
  | 'warnings'
  | 'event'
  | 'syncNotices'
  | 'missingCount'
>

/** Events placed within the obec's area (a box around its circle — close enough for a warning). */
function withinBox(area: MunicipalityArea): Where {
  const dLat = area.eventRadiusKm / 111
  const dLng = area.eventRadiusKm / (111 * Math.cos((area.lat * Math.PI) / 180))
  return {
    and: [
      { lat: { greater_than_equal: area.lat - dLat } },
      { lat: { less_than_equal: area.lat + dLat } },
      { lng: { greater_than_equal: area.lng - dLng } },
      { lng: { less_than_equal: area.lng + dLng } },
    ],
  }
}

/** Saves `events` as candidates of their owner — the obec, or the organizer the import is for (see
 * the module comment) — and keeps the ones already taken over in step with the source
 * (lib/import/sync). An organizer's keys carry their organization: the obec's calendar and a
 * café's may list the same concert, and each owner decides about it on their own. */
export async function storeCandidates(payload: Payload, input: StoreInput, deps: ImportDeps): Promise<StoreResult> {
  const now = deps.now()
  const nowIso = now.toISOString()
  const horizon = input.until ?? addDays(pragueToday(now), IMPORT_LIMITS.horizonDays)
  const { municipality } = input
  const organizationId = input.organizationId ?? null
  const ownKey = (key: string) => (organizationId ? `org${organizationId}:${key}` : key)
  const result: StoreResult = { created: 0, updated: 0, createdIds: [], synced: 0, needsReview: 0 }

  const upcoming: {
    event: ExtractedEvent
    key: string
    ref: string | null
    startsAt: string
    endsAt: string | null
  }[] = []
  const seenKeys = new Set<string>()
  for (const event of [...input.events].sort((a, b) => a.start.date.localeCompare(b.start.date))) {
    if (event.start.date > horizon) continue
    const times = timesOf(event, now)
    if (!times) continue
    const key = ownKey(externalKeyOf(event))
    if (seenKeys.has(key)) continue
    seenKeys.add(key)
    upcoming.push({ event, key, ref: sourceRefOf(event), ...times })
  }
  if (upcoming.length === 0) return result

  // A ref the pass gives more than one event (the weekly yoga on one page) says nothing about which.
  const refCount = new Map<string, number>()
  for (const u of upcoming) if (u.ref) refCount.set(u.ref, (refCount.get(u.ref) ?? 0) + 1)

  const earliest = new Date(new Date(upcoming[0].startsAt).getTime() - DAY_MS).toISOString()
  const latest = new Date(new Date(upcoming[upcoming.length - 1].startsAt).getTime() + 2 * DAY_MS).toISOString()
  const ofObec = { municipality: { equals: municipality.id } }
  const ofOwner: Where = organizationId
    ? { organization: { equals: organizationId } }
    : { and: [ofObec, { organization: { exists: false } }] }
  const select = {
    source: true,
    externalKey: true,
    sourceRef: true,
    status: true,
    title: true,
    description: true,
    startsAt: true,
    endsAt: true,
    timeKnown: true,
    locationText: true,
    lat: true,
    lng: true,
    warnings: true,
    event: true,
    syncNotices: true,
    missingCount: true,
    image: true,
    capacity: true,
    accessibilityTags: true,
  } as const
  const findCandidates = (where: Where) =>
    payload.find({
      collection: 'event-import-candidates',
      where: { and: [ofOwner, where] },
      select,
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })

  const [byKey, byRef, byDay, categories, places, events] = await Promise.all([
    findCandidates({ externalKey: { in: [...seenKeys] } }),
    refCount.size > 0 ? findCandidates({ sourceRef: { in: [...refCount.keys()] } }) : Promise.resolve({ docs: [] }),
    findCandidates({
      and: [{ startsAt: { greater_than_equal: earliest } }, { startsAt: { less_than_equal: latest } }],
    }),
    payload.find({
      collection: 'event-categories',
      depth: 0,
      pagination: false,
      overrideAccess: true,
    }),
    payload.find({
      collection: 'events',
      where: { and: [ofObec, { deletedAt: { exists: false } }] },
      select: { locationText: true, lat: true, lng: true },
      sort: '-createdAt',
      depth: 0,
      limit: 500,
      overrideAccess: true,
    }),
    payload.find({
      collection: 'events',
      where: {
        and: [
          // The obec's own, and the neighbours' within its area — two obce may take over the same
          // regional calendar (a mikroregion's, a MAS's), and the event shouldn't be in twice.
          { or: [ofObec, withinBox(municipality)] },
          { deletedAt: { exists: false } },
          { status: { not_equals: 'cancelled' } },
          { dateTime: { greater_than_equal: earliest } },
          { dateTime: { less_than_equal: latest } },
        ],
      },
      select: { title: true, dateTime: true },
      depth: 0,
      pagination: false,
      overrideAccess: true,
    }),
  ])

  const known = new Map<number, Known>()
  for (const doc of [...byKey.docs, ...byRef.docs, ...byDay.docs]) known.set(doc.id, doc as Known)
  const matched = new Set<number>()
  /** The candidate an event of the pass is: the same key, else the same ref (followed when it's one
   * event's and one candidate's — the event moved to another day), else a similar name that day —
   * the one closest in time, so the 8:00 and the 10:30 mass stay two. */
  const findKnown = (key: string, ref: string | null, title: string, startsAt: string) => {
    const open = [...known.values()].filter((k) => !matched.has(k.id))
    const byItsKey = open.find((k) => k.externalKey === key)
    if (byItsKey) return byItsKey
    if (ref && refCount.get(ref) === 1) {
      const holders = [...known.values()].filter((k) => k.sourceRef === ref)
      if (holders.length === 1 && !matched.has(holders[0].id)) return holders[0]
    }
    const day = pragueDateKey(startsAt)
    const at = new Date(startsAt).getTime()
    return open
      .filter((k) => pragueDateKey(k.startsAt) === day && similarTitles(k.title, title))
      .sort((a, b) => Math.abs(new Date(a.startsAt).getTime() - at) - Math.abs(new Date(b.startsAt).getTime() - at))[0]
  }

  const categoryByName = new Map(categories.docs.map((c) => [normalizeText(c.name), c.id]))
  const knownPlaces = new Map<string, Point>()
  for (const e of places.docs) {
    const name = normalizeText(e.locationText ?? '')
    if (name && !knownPlaces.has(name) && Number.isFinite(e.lat) && Number.isFinite(e.lng)) {
      knownPlaces.set(name, { lat: e.lat, lng: e.lng })
    }
  }
  const geocodeCache = new Map<string, Point | null>()
  const locate = (event: ExtractedEvent) =>
    locateEvent({ ...event, locationText: locationTextOf(event) }, municipality, {
      geocode: deps.geocode,
      knownPlaces,
      cache: geocodeCache,
    })

  /** The event's picture saved as media (lib/import/images) — fetched like the pages are. */
  const saveImage = (url: string, title: string) => saveEventImage(payload, url, title, (u) => deps.fetchUrl(u))

  const toSync: SyncPair[] = []
  let detailBudget = IMPORT_LIMITS.detailPagesPerRun
  const posters: PosterBudget = input.readPosters ? { left: IMPORT_LIMITS.postersPerRun } : null
  let syncDetailBudget = IMPORT_LIMITS.syncDetailPagesPerRun

  // The pages of the events new to this pass, opened a few at a time ahead of the loop below — the
  // soonest first, within the run's detail budget — instead of one after another. One with a key
  // already known is left to the loop (it's an update, opened only when it lacks something).
  const opened = new Map<ExtractedEvent, Promise<ExtractedEvent>>()
  const knownKeys = new Set([...known.values()].map((k) => k.externalKey))
  const toOpen = upcoming
    .filter((u) => worthOpening(u.event) && lacksDetails(u.event) && !u.event.cancelled && !knownKeys.has(u.key))
    .slice(0, detailBudget)
  detailBudget -= toOpen.length
  let nextToOpen = 0
  const slots = new Map<ExtractedEvent, (event: ExtractedEvent) => void>()
  for (const u of toOpen) opened.set(u.event, new Promise((resolve) => slots.set(u.event, resolve)))
  const opener = async () => {
    while (nextToOpen < toOpen.length) {
      const { event } = toOpen[nextToOpen++]
      slots.get(event)!(await completeFromDetailPage(event, municipality.name, deps, posters))
    }
  }
  const openingAll = Promise.all(Array.from({ length: Math.min(DETAIL_CONCURRENCY, toOpen.length) }, opener))

  for (const item of upcoming) {
    const { key, ref } = item
    let { event: extracted, startsAt, endsAt } = item
    const existing = findKnown(key, ref, extracted.title, startsAt)
    if (existing) {
      matched.add(existing.id)
      // Another source of the obec lists it too (a regional calendar besides its own web): it's kept in
      // step with the source it came from only — two sources wording it differently would otherwise
      // change it back and forth on every pass, its registrants told each time.
      const existingSource = relationNumber(existing.source)
      if (existingSource && existingSource !== input.sourceId) continue
      if (existing.status === 'approved') {
        // Taken over: kept in step with its source (lib/import/sync) — the obec's calendar, not a
        // pasted program read once.
        if (!input.sourceId || !existing.event) continue
        let event = extracted
        const incomplete = !locationTextOf(event) || !event.start.time
        if (input.fullPass && incomplete && worthOpening(event) && syncDetailBudget > 0) {
          syncDetailBudget--
          event = await completeFromDetailPage(event, municipality.name, deps)
        }
        const times = timesOf(event, now) ?? { startsAt, endsAt }
        toSync.push({ candidate: existing, extracted: event, key, ref, ...times })
        continue
      }
      // Rejected: left alone for good. Still undecided: kept in step with the source.
      if (existing.status !== 'pending') continue
      // One still waiting with a gap the list doesn't fill (found before its page was read, or the
      // page couldn't be read then) — completed from its page on a full pass, as a new one would be.
      const gaps = new Set((existing.warnings as string[] | null) ?? [])
      const lacking = !existing.description || gaps.has('time_missing') || LOCATION_WARNINGS.some((w) => gaps.has(w))
      if (opened.has(extracted)) {
        extracted = await opened.get(extracted)!
        const completed = timesOf(extracted, now)
        if (completed) ({ startsAt, endsAt } = completed)
      } else if (input.fullPass && lacking && worthOpening(extracted) && detailBudget > 0) {
        detailBudget--
        extracted = await completeFromDetailPage(extracted, municipality.name, deps, posters)
        const completed = timesOf(extracted, now)
        if (completed) ({ startsAt, endsAt } = completed)
      }
      const warnings = new Set((existing.warnings as string[] | null) ?? [])
      const cancelledBefore = warnings.has('cancelled_at_source')
      const wasMissing = warnings.has('missing_at_source') || (existing.missingCount ?? 0) > 0
      if (extracted.cancelled) warnings.add('cancelled_at_source')
      else warnings.delete('cancelled_at_source')
      warnings.delete('missing_at_source')
      const moved = existing.externalKey !== key
      // A place the source now gives (or gives differently) — looked up again, its warning with it.
      // The list's "Šlakhamerský mlýn" isn't a change from "Šlakhamerský mlýn, Šlakhamry 222" its
      // own page gave last time — the address isn't thrown away again.
      const place = locationTextOf(extracted)
      const placeChanged = Boolean(place) && !normalizeText(existing.locationText ?? '').includes(normalizeText(place!))
      const described = !existing.description && Boolean(extracted.description)
      // What the event form asks for that the candidate still lacks and the page now gives.
      const image = !existing.image && extracted.imageUrl ? await saveImage(extracted.imageUrl, extracted.title) : null
      const tags =
        accessibilityTagsOf(existing.accessibilityTags).length === 0 ? accessibilityTagsOf(extracted.accessibilityTags) : []
      const capacity = !existing.capacity ? capacityOf(extracted.capacity) : null
      // An end the list doesn't state keeps the one the page gave.
      endsAt = endsAt ?? existing.endsAt ?? null
      const changed =
        described ||
        (existing.endsAt ?? null) !== endsAt ||
        existing.startsAt !== startsAt ||
        existing.title !== extracted.title ||
        cancelledBefore !== extracted.cancelled ||
        wasMissing ||
        moved ||
        placeChanged ||
        image !== null ||
        tags.length > 0 ||
        capacity !== null
      if (!changed) continue
      if (extracted.start.time) warnings.delete('time_missing')
      let relocated: { locationText: string; lat: number | null; lng: number | null } | null = null
      if (placeChanged) {
        const located = await locate(extracted)
        for (const w of LOCATION_WARNINGS) warnings.delete(w)
        if ('warning' in located) warnings.add(located.warning)
        relocated = {
          locationText: place!,
          lat: 'point' in located ? located.point.lat : null,
          lng: 'point' in located ? located.point.lng : null,
        }
      }
      try {
        await payload.update({
          collection: 'event-import-candidates',
          id: existing.id,
          data: {
            title: extracted.title,
            startsAt,
            endsAt,
            timeKnown: Boolean(extracted.start.time),
            warnings: [...warnings],
            missingCount: 0,
            lastSeenAt: nowIso,
            ...(moved ? { externalKey: key, sourceRef: ref } : {}),
            ...(relocated ?? {}),
            ...(extracted.description ? { description: withoutContacts(extracted.description) } : {}),
            ...(image !== null ? { image } : {}),
            ...(tags.length > 0 ? { accessibilityTags: tags } : {}),
            ...(capacity !== null ? { capacity } : {}),
          },
          overrideAccess: true,
        })
        result.updated++
      } catch (error) {
        logger.info('Import candidate not updated', {
          event: 'import.candidate_update_skipped',
          candidateId: existing.id,
          ...serializeError(error),
        })
      }
      continue
    }

    if (extracted.cancelled) continue
    // Past the run's limit nothing new is added — but the rest are still matched above, or the
    // events after the cut would look missing from their source (markMissing).
    if (result.created >= IMPORT_LIMITS.candidatesPerRun) continue

    let event = extracted
    if (opened.has(event)) {
      event = await opened.get(event)!
    } else if (worthOpening(event) && lacksDetails(event) && detailBudget > 0) {
      detailBudget--
      event = await completeFromDetailPage(event, municipality.name, deps, posters)
    }
    const times = timesOf(event, now)
    if (!times) continue

    const warnings: ImportWarning[] = []
    const locationText = locationTextOf(event)
    const located = await locate(event)
    if ('warning' in located) warnings.push(located.warning)
    if (!event.start.time) warnings.push('time_missing')
    const categoryIds = [
      ...new Set(event.categoryNames.map((n) => categoryByName.get(normalizeText(n))).filter((id): id is number => id != null)),
    ]
    if (categoryIds.length === 0) warnings.push('no_category')
    const day = pragueDateKey(times.startsAt)
    const duplicate = events.docs.find((e) => pragueDateKey(e.dateTime) === day && similarTitles(e.title, event.title))
    if (duplicate) warnings.push('possible_duplicate')
    const image = event.imageUrl ? await saveImage(event.imageUrl, event.title) : null

    try {
      const created = await payload.create({
        collection: 'event-import-candidates',
        data: {
          municipality: municipality.id,
          organization: organizationId,
          source: input.sourceId,
          origin: input.origin,
          originLabel: input.originLabel,
          requestedBy: input.requestedBy,
          externalKey: key,
          sourceRef: ref,
          status: 'pending',
          title: event.title,
          description: withoutContacts(event.description),
          startsAt: times.startsAt,
          endsAt: times.endsAt,
          timeKnown: Boolean(event.start.time),
          locationText,
          lat: 'point' in located ? located.point.lat : null,
          lng: 'point' in located ? located.point.lng : null,
          detailUrl: event.detailUrl,
          categories: categoryIds,
          isPaid: event.isPaid ?? false,
          priceCzk: event.isPaid ? event.priceCzk : null,
          image,
          accessibilityTags: accessibilityTagsOf(event.accessibilityTags),
          capacity: capacityOf(event.capacity),
          warnings,
          duplicateOf: duplicate?.id ?? null,
          lastSeenAt: nowIso,
        },
        overrideAccess: true,
      })
      known.set(created.id, created as Known)
      matched.add(created.id)
      result.created++
      result.createdIds.push(created.id)
    } catch (error) {
      // Another import found the same event a moment earlier (the unique key) — it's there already.
      // Its picture, saved for nothing, is left to the nightly clean-up (orphaned-uploads).
      logger.info('Import candidate not created', {
        event: 'import.candidate_skipped',
        key,
        ...serializeError(error),
      })
    }
  }

  // Pages opened ahead for events the loop then didn't take (matched a rejected one, past the run's
  // limit) — finished before the run is.
  await openingAll

  if (toSync.length > 0) {
    const synced = await syncTakenOver(payload, toSync, {
      municipalityId: municipality.id,
      sourceId: input.sourceId,
      // Titles exactly as the source writes them — no AI rewording that'd look like a change.
      deterministic: Boolean(input.format && DETERMINISTIC_FORMATS.has(input.format)),
      now,
      locate,
    })
    result.synced += synced.synced
    result.needsReview += synced.needsReview
  }
  if (input.sourceId) {
    const missing = await markMissing(payload, {
      sourceId: input.sourceId,
      owner: ofOwner,
      from: upcoming[0].startsAt,
      to: upcoming[upcoming.length - 1].startsAt,
      matched,
      now,
    })
    result.needsReview += missing.newlyNoticed
  }
  return result
}

/**
 * The events of the obec (or the organizer's organization) already read — its candidates from today
 * to `until`, approved, waiting or rejected, from any of its sources or pasted programs — as the AI is
 * shown them (AiContext.known): it confirms the ones still listed instead of writing them out again,
 * so nothing is read (and paid for) twice, nor taken in twice. The soonest MAX_KNOWN_EVENTS.
 */
export async function knownEventsFor(
  payload: Payload,
  {
    municipalityId,
    organizationId,
    until,
    now,
  }: { municipalityId: number; organizationId?: number | null; until: string; now: Date },
): Promise<{ ref: string; event: ExtractedEvent }[]> {
  const owner: Where = organizationId
    ? { organization: { equals: organizationId } }
    : { and: [{ municipality: { equals: municipalityId } }, { organization: { exists: false } }] }
  const [candidates, categories] = await Promise.all([
    payload.find({
      collection: 'event-import-candidates',
      where: {
        and: [
          owner,
          { startsAt: { greater_than_equal: pragueWallTimeToIso(pragueToday(now), '00:00') } },
          { startsAt: { less_than: pragueWallTimeToIso(addDays(until, 1), '00:00') } },
        ],
      },
      select: {
        title: true,
        description: true,
        startsAt: true,
        endsAt: true,
        timeKnown: true,
        locationText: true,
        detailUrl: true,
        categories: true,
        isPaid: true,
        priceCzk: true,
      },
      sort: 'startsAt',
      limit: MAX_KNOWN_EVENTS,
      depth: 0,
      overrideAccess: true,
    }),
    payload.find({ collection: 'event-categories', depth: 0, pagination: false, overrideAccess: true }),
  ])
  const categoryName = new Map(categories.docs.map((c) => [c.id, c.name]))
  return candidates.docs.map((c) => {
    const start = instantToPragueWallTime(new Date(c.startsAt))
    const end = c.endsAt ? instantToPragueWallTime(new Date(c.endsAt)) : null
    return {
      ref: `K${c.id}`,
      event: {
        title: c.title,
        description: c.description ?? null,
        start: { date: start.date, time: c.timeKnown === false ? null : start.time },
        end,
        locationName: c.locationText ?? null,
        address: null,
        detailUrl: c.detailUrl ?? null,
        categoryNames: (c.categories ?? [])
          .map((id) => categoryName.get(relationNumber(id) ?? -1))
          .filter((name): name is string => Boolean(name)),
        isPaid: c.isPaid ?? null,
        priceCzk: c.priceCzk ?? null,
        cancelled: false,
        externalId: null,
      },
    }
  })
}

/** The obec as the pipeline needs it — the categories the AI may pick from, whether it has the
 * scraping package (Municipalities.importAiEnabled) or is suspended, and the input tokens one run
 * may use (lib/billing/scraping). */
export async function loadImportContext(
  payload: Payload,
  municipalityId: number | string,
): Promise<{
  municipality: StoreInput['municipality']
  aiContext: AiContext
  /** The obec pays for the AI import (Municipalities.importAiEnabled). */
  aiEnabled: boolean
  /** Doesn't pay — no AI at all (Municipalities.billingStatus). */
  suspended: boolean
  /** The technical safety net on one run (BillingSettings.maxInputTokensPerRun or the obec's own). */
  maxInputTokensPerRun: number
  /** Reads with the AI left this licence year (lib/billing/scraping-runs) — none left, no AI. */
  runsLeft: number
} | null> {
  const municipality = await payload
    .findByID({ collection: 'municipalities', id: municipalityId, depth: 0, overrideAccess: true })
    .catch(() => null)
  if (!municipality) return null
  const categories = await payload.find({
    collection: 'event-categories',
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  return {
    municipality: {
      id: municipality.id,
      name: municipality.name,
      lat: municipality.lat,
      lng: municipality.lng,
      eventRadiusKm: municipality.eventRadiusKm ?? 15,
    },
    aiContext: {
      municipalityName: municipality.name,
      categoryNames: categories.docs.map((c) => c.name).sort(),
    },
    aiEnabled: municipality.importAiEnabled === true,
    suspended: servicesHeld(municipality.billingStatus),
    maxInputTokensPerRun: (await scrapingLimitsOf(payload, municipality.id)).maxInputTokensPerRun,
    runsLeft: (await scrapingRunsUsageOf(payload, municipality.id, new Date())).remaining,
  }
}
