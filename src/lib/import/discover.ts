import { parse } from 'node-html-parser'

import { mainContentText } from './content'
import { decodeBody, ImportFetchError, normalizeSourceUrl, sniffFileType, type FetchedResource } from './fetch'
import { extractJsonLdEvents, extractMicrodataEvents, feedEvents, findCalendarFeeds, looksLikeFeed } from './html'
import { looksLikeIcal } from './ical'
import { eventLinesOf, normalizeText } from './normalize'
import { pragueToday } from './time'
import { looksLikeWordPress, readTribeEvents } from './wordpress'

/**
 * Where on a web its events are — asked when a source is added, for the address its admin typed
 * (often just the homepage). A handful of requests, never a crawl: the page itself, the calendars it
 * points to, its sitemap, the links of its menu that sound like a calendar, The Events Calendar's
 * JSON on a WordPress web. Up to three addresses come back, each said to be free to read (iCal,
 * structured data — no AI) or one that draws on the obec's reads. Only when nothing at all was found
 * does the AI pick from the menu's links — a small call that is never one of the reads (usage-events
 * `event_import_discovery`, lib/billing/scraping-runs). Nothing is read for events here: the admin picks
 * an address and adds it as a source.
 */

export type DiscoveredKind = 'ical' | 'structured' | 'page'

export type DiscoveredSource = {
  url: string
  /** The page's own title, or the text of the link it was found by. */
  title: string | null
  kind: DiscoveredKind
  /** Read with no AI — never one of the obec's reads. */
  free: boolean
  /** For the admin: "zdarma (iCal/strukturovaná data)" or "čerpá načtení". */
  label: string
  /** Why it's offered. */
  reason: string
}

export type DiscoverDeps = {
  /** The import's fetch — the public internet only, robots.txt respected, our User-Agent. */
  fetchUrl: (url: string) => Promise<FetchedResource>
  /** Picks the events page out of the menu's links — absent where the obec has no AI. */
  pickWithAi?: (links: { text: string; url: string }[]) => Promise<string[]>
  now: () => Date
}

export const FREE_LABEL = 'zdarma (iCal/strukturovaná data)'
export const METERED_LABEL = 'čerpá načtení'

/** Requests one discovery may make in all — the page, its sitemap, a few links. */
const MAX_FETCHES = 10
/** Links that sound like a calendar, opened to see what they hold. */
const MAX_LINKS_CHECKED = 4
/** Links of the menu shown to the AI. */
const MAX_LINKS_FOR_AI = 60
const MAX_RESULTS = 3

/** What the text or address of a link to the events page says — with its weight. */
const KEYWORDS: [RegExp, number][] = [
  [/kalendar[\s-]*akci|kalendar[\s-]*udalosti|events?[\s-]*calendar/, 6],
  [/kalendar/, 5],
  [/\bakce\b|\bakci\b|pozvank|\bevents?\b/, 4],
  [/udalost|program|co se deje|deni v obci/, 3],
  [/kultur|volny cas|sport/, 1],
]
/** Never the events page: the notice board, news, contacts, galleries, documents. */
const NOT_EVENTS =
  /uredni[\s-]*desk|aktualit|novink|kontakt|galeri|fotogaler|dokument|vyhlask|zastupitel|rozpocet|gdpr|cookies|mapa[\s-]*stranek|prihlas|login/

const siteOf = (url: string) => new URL(url).hostname.toLowerCase().replace(/^www\./, '')
const sameSite = (a: string, b: string) => {
  try {
    const x = siteOf(a)
    const y = siteOf(b)
    return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`)
  } catch {
    return false
  }
}

const absolute = (href: string | undefined | null, base: string): string | null => {
  if (!href) return null
  try {
    const url = new URL(href.trim().replace(/^webcal:\/\//i, 'https://'), base)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    url.hash = ''
    return url.toString()
  } catch {
    return null
  }
}

const scoreOf = (text: string, url: string): number => {
  const haystack = `${normalizeText(text)} ${normalizeText(decodeURIComponent(new URL(url).pathname))}`
  if (NOT_EVENTS.test(haystack)) return 0
  return KEYWORDS.reduce((best, [re, weight]) => (re.test(haystack) ? Math.max(best, weight) : best), 0)
}

const titleOf = (html: string): string | null => {
  try {
    return parse(html).querySelector('title')?.textContent.replace(/\s+/g, ' ').trim().slice(0, 120) || null
  } catch {
    return null
  }
}

type Link = { text: string; url: string; inMenu: boolean }

/** The page's links on its own site, once each — the menu's marked. */
function linksOf(html: string, pageUrl: string): Link[] {
  const root = parse(html, { comment: false })
  const links = new Map<string, Link>()
  for (const a of root.querySelectorAll('a[href]')) {
    const url = absolute(a.getAttribute('href'), pageUrl)
    if (!url || !sameSite(url, pageUrl) || url === pageUrl) continue
    if (/\.(?:pdf|jpe?g|png|gif|docx?|xlsx?|zip)(?:$|\?)/i.test(url)) continue
    const text = (a.textContent || a.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 80)
    if (!text) continue
    const inMenu = Boolean(a.closest('nav, header, [role="navigation"], .menu, #menu, .navigation'))
    const known = links.get(url)
    if (!known) links.set(url, { text, url, inMenu })
    else if (inMenu) known.inMenu = true
  }
  return [...links.values()]
}

/** The addresses a sitemap lists (a sitemap index: the first of its sitemaps that has pages). */
function sitemapLocations(xml: string): { pages: string[]; sitemaps: string[] } {
  const locs = [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, '&'))
  return /<sitemapindex[\s>]/i.test(xml) ? { pages: [], sitemaps: locs } : { pages: locs, sitemaps: [] }
}

type Classified = {
  url: string
  title: string | null
  kind: DiscoveredKind
  free: boolean
  datedLines: number
  reason: string
  html: string | null
}

/**
 * Finds up to three addresses on the web of `rawUrl` to read events from — see the module comment.
 * Throws ImportFetchError when the address itself can't be read (not public, robots.txt, down).
 */
export async function discoverSources(rawUrl: string, deps: DiscoverDeps): Promise<DiscoveredSource[]> {
  const start = normalizeSourceUrl(rawUrl).toString()
  let fetches = 0
  const fetchOnce = async (url: string): Promise<FetchedResource | null> => {
    if (fetches >= MAX_FETCHES) return null
    fetches++
    try {
      return await deps.fetchUrl(url)
    } catch {
      return null
    }
  }
  const today = pragueToday(deps.now())

  /** What one address holds — free to read, a page for the AI, or nothing about events. */
  const classify = async (resource: FetchedResource, linkText: string | null): Promise<Classified[]> => {
    const url = resource.url
    if (sniffFileType(resource.body)) return []
    const text = decodeBody(resource)
    if (looksLikeIcal(text)) {
      return [{ url, title: linkText, kind: 'ical', free: true, datedLines: 0, reason: 'Kalendář iCal.', html: null }]
    }
    if (looksLikeFeed(text) && !/<html[\s>]/i.test(text.slice(0, 1000))) {
      return feedEvents(text, url).length > 0
        ? [{ url, title: linkText, kind: 'structured', free: true, datedLines: 0, reason: 'RSS s daty akcí.', html: null }]
        : []
    }
    const title = titleOf(text) ?? linkText
    const found: Classified[] = []
    for (const feed of findCalendarFeeds(text, url).slice(0, 2)) {
      found.push({
        url: feed,
        title: linkText ?? title,
        kind: 'ical',
        free: true,
        datedLines: 0,
        reason: 'Kalendář iCal, na který stránka odkazuje.',
        html: null,
      })
    }
    if (extractJsonLdEvents(text, url).length > 0 || extractMicrodataEvents(text, url).length > 0) {
      found.push({
        url,
        title,
        kind: 'structured',
        free: true,
        datedLines: 0,
        reason: 'Stránka popisuje akce strukturovanými daty (schema.org).',
        html: text,
      })
    } else if (looksLikeWordPress(text)) {
      const tribe = await readTribeEvents(url, { from: today }, async (u) => {
        const r = await fetchOnce(u)
        if (!r) throw new ImportFetchError('limit', 'network')
        return r
      }).catch(() => null)
      if (tribe && tribe.length > 0) {
        found.push({
          url,
          title,
          kind: 'structured',
          free: true,
          datedLines: 0,
          reason: 'Kalendář akcí WordPressu (The Events Calendar).',
          html: text,
        })
      }
    }
    if (found.some((f) => f.url === url)) return found
    const lines = eventLinesOf(mainContentText(text, url, { list: true }))
    const datedLines = lines ? lines.split('\n').length : 0
    // A page with a few dated lines lists events — read by the AI.
    if (datedLines >= 3) {
      found.push({ url, title, kind: 'page', free: false, datedLines, reason: 'Stránka s daty akcí — čte ji AI.', html: text })
    } else {
      found.push({ url, title, kind: 'page', free: false, datedLines, reason: '', html: text })
    }
    return found
  }

  const first = await deps.fetchUrl(start)
  fetches++
  const results = new Map<string, Classified>()
  const add = (items: Classified[]) => {
    for (const item of items) {
      const known = results.get(item.url)
      if (!known || (item.free && !known.free) || item.datedLines > known.datedLines) results.set(item.url, item)
    }
  }
  const startItems = await classify(first, null)
  const startPage = startItems.find((i) => i.url === first.url && i.html)
  add(startItems.filter((i) => i.free || i.datedLines >= 3))

  if (![...results.values()].some((r) => r.free)) {
    // Links that sound like the events page: the page's own, its <link rel="alternate">, its sitemap.
    const links: Link[] = startPage?.html ? linksOf(startPage.html, first.url) : []
    if (startPage?.html) {
      for (const link of parse(startPage.html).querySelectorAll('link[rel="alternate"]')) {
        const type = link.getAttribute('type') ?? ''
        const url = absolute(link.getAttribute('href'), first.url)
        if (url && sameSite(url, first.url) && /rss|atom|calendar/i.test(type)) {
          links.push({ text: link.getAttribute('title') ?? 'RSS', url, inMenu: false })
        }
      }
    }
    const origin = new URL(first.url).origin
    const sitemap = await fetchOnce(`${origin}/sitemap.xml`)
    if (sitemap) {
      const listed = sitemapLocations(decodeBody(sitemap))
      let pages = listed.pages
      const sitemaps = listed.sitemaps
      if (sitemaps.length > 0) {
        const child = sitemaps.find((s) => /page|stran|akce|event/i.test(s)) ?? sitemaps[0]
        const nested = sameSite(child, first.url) ? await fetchOnce(child) : null
        pages = nested ? sitemapLocations(decodeBody(nested)).pages : []
      }
      for (const url of pages.slice(0, 2000)) {
        if (sameSite(url, first.url)) links.push({ text: '', url, inMenu: false })
      }
    }
    const ranked = links
      .map((l) => ({ ...l, score: scoreOf(l.text, l.url) + (l.inMenu ? 1 : 0) }))
      .filter((l) => l.score > 1 && !results.has(l.url))
      .sort((a, b) => b.score - a.score || a.url.length - b.url.length)
    const checked = new Set<string>()
    for (const link of ranked) {
      if (checked.size >= MAX_LINKS_CHECKED) break
      if (checked.has(link.url)) continue
      checked.add(link.url)
      const resource = await fetchOnce(link.url)
      if (!resource) continue
      add((await classify(resource, link.text || null)).filter((i) => i.free || i.datedLines >= 3))
    }

    // Nothing at all: the AI picks from the menu's links — a small call, never one of the reads.
    if (results.size === 0 && deps.pickWithAi && startPage?.html) {
      const menu = links.filter((l) => l.inMenu && l.text)
      const offered = (menu.length >= 5 ? menu : links.filter((l) => l.text))
        .filter((l) => !NOT_EVENTS.test(normalizeText(`${l.text} ${l.url}`)))
        .slice(0, MAX_LINKS_FOR_AI)
        .map(({ text, url }) => ({ text, url }))
      // The AI failing (down, over the obec's limits) only means no suggestion — never a failed search.
      const picked = offered.length > 0 ? await deps.pickWithAi(offered).catch(() => [] as string[]) : []
      // Only what the menu offered — never an address the answer made up.
      const offeredUrls = new Set(offered.map((o) => o.url))
      for (const url of picked.filter((u) => offeredUrls.has(u)).slice(0, MAX_RESULTS)) {
        const resource = await fetchOnce(url)
        const items = resource ? await classify(resource, offered.find((o) => o.url === url)?.text ?? null) : []
        const usable = items.filter((i) => i.free || i.datedLines >= 3)
        if (usable.length > 0) add(usable)
        else {
          add([
            {
              url,
              title: offered.find((o) => o.url === url)?.text ?? null,
              kind: 'page',
              free: false,
              datedLines: 0,
              reason: 'Doporučila AI podle menu webu — zkontrolujte, že na stránce jsou akce.',
              html: null,
            },
          ])
        }
      }
    }
  }

  const order: Record<DiscoveredKind, number> = { ical: 0, structured: 1, page: 2 }
  return [...results.values()]
    .sort((a, b) => Number(b.free) - Number(a.free) || order[a.kind] - order[b.kind] || b.datedLines - a.datedLines)
    .slice(0, MAX_RESULTS)
    .map(({ url, title, kind, free, reason }) => ({
      url,
      title,
      kind,
      free,
      label: free ? FREE_LABEL : METERED_LABEL,
      reason,
    }))
}
