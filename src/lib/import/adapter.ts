import { parse, NodeType, type HTMLElement, type Node } from 'node-html-parser'

import type { ExtractedEvent } from './contracts'
import { parseCzechDateTime, parseCzechTime } from './czech-dates'
import { isoToWallTime } from './html'
import { similarTitles } from './normalize'
import { pragueToday } from './time'

/**
 * A source's learned adapter: CSS selectors for its event list, written by the AI once, after it read
 * the page — then checked against that very read before they're trusted (validateAdapter). Later reads
 * run the selectors first: no tokens, so not one of the obec's reads (lib/billing/scraping-runs). When
 * they find nothing or something implausible, the AI reads the page again and writes new ones
 * (lib/import/pipeline — the self-healing). Dates and times are read deterministically (czech-dates).
 */

export type SourceAdapter = {
  version: 1
  /** One element per event. */
  block: string
  /** Inside the block. */
  title: string
  date: string
  time?: string | null
  place?: string | null
  link?: string | null
  /** The list was read as the browser showed it — the adapter runs on the rendered page too. */
  rendered?: boolean
}

/** Consecutive failures (the adapter finding nothing, or new selectors not checking out) after which no
 * new adapter is learned for the source — each try costs a small AI call. */
export const ADAPTER_MAX_FAILURES = 3

/** AI events a page must have before an adapter is learned from it — too few to check one against. */
export const ADAPTER_MIN_EVENTS = 3

/** How much of the AI's events the selectors must find — and how much of what they find the AI found. */
const MIN_RECALL = 0.8
const MIN_PRECISION = 0.7

const MAX_SELECTOR_CHARS = 200

const safeSelector = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_SELECTOR_CHARS && !/[{}<>]/.test(value)

/** The stored value as an adapter, or null when it isn't one (an old shape, a hand-edited one). */
export function asAdapter(value: unknown): SourceAdapter | null {
  if (!value || typeof value !== 'object') return null
  const a = value as Record<string, unknown>
  if (a.version !== 1 || !safeSelector(a.block) || !safeSelector(a.title) || !safeSelector(a.date)) return null
  for (const key of ['time', 'place', 'link'] as const) {
    if (a[key] != null && !safeSelector(a[key])) return null
  }
  return {
    version: 1,
    block: a.block,
    title: a.title,
    date: a.date,
    time: (a.time as string | null) ?? null,
    place: (a.place as string | null) ?? null,
    link: (a.link as string | null) ?? null,
    rendered: a.rendered === true,
  }
}

const clean = (value: string | undefined | null) => value?.replace(/\s+/g, ' ').trim() ?? ''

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

/** `selector` inside `block` — the block itself when the selector is ":scope". Null when the
 * selector doesn't parse. */
function pick(block: HTMLElement, selector: string | null | undefined): HTMLElement | null {
  if (!selector) return null
  if (selector.trim() === ':scope') return block
  try {
    return block.querySelector(selector)
  } catch {
    return null
  }
}

/** Throws when a selector doesn't parse — told apart from one that finds nothing. */
export class AdapterSelectorError extends Error {}

/** The events `adapter` finds on `html`. Dates come from `datetime`/`content` attributes when the page
 * has them, else from the text (czech-dates). */
export function runAdapter(html: string, adapter: SourceAdapter, pageUrl: string, now: Date = new Date()): ExtractedEvent[] {
  const today = pragueToday(now)
  const root = parse(html, { comment: false })
  let blocks: HTMLElement[]
  try {
    blocks = root.querySelectorAll(adapter.block)
  } catch {
    throw new AdapterSelectorError('block selector')
  }
  const events: ExtractedEvent[] = []
  for (const block of blocks) {
    const titleEl = pick(block, adapter.title)
    const title = clean(titleEl?.textContent)
    const dateEl = pick(block, adapter.date)
    if (!title || !dateEl) continue
    const machine = isoToWallTime(dateEl.getAttribute('datetime') ?? dateEl.getAttribute('content'))
    const dateText = clean(dateEl.textContent)
    const parsed = parseCzechDateTime(dateText, today)
    const start = machine ?? parsed?.start
    if (!start) continue
    let time = start.time
    let endTime = parsed?.end && parsed.end.date === start.date ? parsed.end.time : null
    const timeEl = pick(block, adapter.time)
    if (timeEl && timeEl !== dateEl) {
      const t = parseCzechTime(clean(timeEl.textContent))
      time = time ?? t.start
      endTime = endTime ?? t.end
    }
    const linkEl = pick(block, adapter.link) ?? titleEl?.closest('a') ?? titleEl?.querySelector('a') ?? null
    const detailUrl = absolute(linkEl?.getAttribute('href'), pageUrl)
    const place = clean(pick(block, adapter.place)?.textContent) || null
    const end =
      parsed?.end && parsed.end.date > start.date
        ? parsed.end
        : endTime && time && endTime > time
          ? { date: start.date, time: endTime }
          : null
    events.push({
      title: title.slice(0, 200),
      description: null,
      start: { date: start.date, time },
      end,
      locationName: place?.slice(0, 200) ?? null,
      address: null,
      detailUrl: detailUrl === pageUrl ? null : detailUrl,
      categoryNames: [],
      isPaid: null,
      priceCzk: null,
      cancelled: /zru[sš]en|odlo[zž]en/i.test(`${title} ${clean(block.textContent).slice(0, 300)}`),
      externalId: null,
    })
  }
  return events
}

/**
 * Whether what an adapter found is believable enough to use without the AI: something found, its
 * titles not all the same (a selector that hit the heading of every block), its dates not one date for
 * all (a selector that hit the page's "today").
 */
export function adapterResultSane(events: ExtractedEvent[]): boolean {
  if (events.length === 0) return false
  if (events.length >= 3) {
    if (new Set(events.map((e) => e.title.toLowerCase())).size === 1) return false
    if (new Set(events.map((e) => e.start.date)).size === 1 && events.length >= 5) return false
  }
  return events.every((e) => e.title.length >= 2 && e.title.length <= 200 && !/^\d[\d.\s:-]*$/.test(e.title))
}

/** The events `adapter` finds on every page of a list (a rendered list's further pages included). */
export function runAdapterOn(
  pages: { url: string; html: string }[],
  adapter: SourceAdapter,
  now: Date = new Date(),
): ExtractedEvent[] {
  return pages.flatMap((page) => runAdapter(page.html, adapter, page.url, now))
}

/** The adapter checked against the AI's read of the same pages: run on the same HTML, it has to find
 * most of the AI's events in the window (same day, similar name), and most of what it finds there has
 * to be among them. The events the AI only confirmed (`alreadyRead`) count too — they're on the page. */
export function validateAdapter(
  pages: { url: string; html: string }[],
  adapter: SourceAdapter,
  aiEvents: ExtractedEvent[],
  { now = new Date(), until }: { now?: Date; until?: string } = {},
): { ok: boolean; recall: number; precision: number; found: number } {
  let found: ExtractedEvent[]
  try {
    found = runAdapterOn(pages, adapter, now)
  } catch {
    return { ok: false, recall: 0, precision: 0, found: 0 }
  }
  const today = pragueToday(now)
  const inWindow = (e: ExtractedEvent) => e.start.date >= today && (!until || e.start.date <= until)
  const expected = aiEvents.filter(inWindow)
  const got = found.filter(inWindow)
  if (expected.length === 0 || got.length === 0) return { ok: false, recall: 0, precision: 0, found: found.length }
  const same = (a: ExtractedEvent, b: ExtractedEvent) => a.start.date === b.start.date && similarTitles(a.title, b.title)
  const recall = expected.filter((e) => got.some((g) => same(e, g))).length / expected.length
  const precision = got.filter((g) => expected.some((e) => same(e, g))).length / got.length
  return {
    ok: recall >= MIN_RECALL && precision >= MIN_PRECISION && adapterResultSane(found),
    recall,
    precision,
    found: found.length,
  }
}

// --- The page as the AI is shown it to write selectors ---------------------------------------

const DROPPED = new Set([
  'script',
  'style',
  'noscript',
  'svg',
  'template',
  'iframe',
  'head',
  'link',
  'meta',
  'img',
  'picture',
  'source',
  'input',
  'select',
  'button',
  'form',
])
const KEPT_ATTRIBUTES = ['id', 'class', 'href', 'datetime', 'itemprop', 'role']
const SKELETON_TEXT_CHARS = 80
export const SKELETON_MAX_CHARS = 40_000

/**
 * The page's markup with nothing but its structure: tags with their id, class, href and datetime,
 * texts cut short, scripts, styles, pictures and forms left out — the cheapest form the AI can still
 * write selectors from. The site's menus and footers stay out too.
 */
export function htmlSkeleton(html: string): string {
  const root = parse(html, { comment: false })
  const start = root.querySelector('main') ?? root.querySelector('[role="main"]') ?? root.querySelector('body') ?? root
  const out: string[] = []
  let length = 0
  const push = (part: string) => {
    out.push(part)
    length += part.length
  }
  const walk = (node: Node, depth: number) => {
    if (length > SKELETON_MAX_CHARS) return
    if (node.nodeType === NodeType.TEXT_NODE) {
      const text = clean(node.textContent)
      if (text) push(text.length > SKELETON_TEXT_CHARS ? `${text.slice(0, SKELETON_TEXT_CHARS)}…` : text)
      return
    }
    if (node.nodeType !== NodeType.ELEMENT_NODE) return
    const el = node as HTMLElement
    const tag = el.rawTagName?.toLowerCase()
    if (!tag) {
      for (const child of el.childNodes) walk(child, depth)
      return
    }
    if (DROPPED.has(tag) || (depth > 0 && /^(?:nav|footer|header|aside)$/.test(tag))) return
    const attrs = KEPT_ATTRIBUTES.map((name) => {
      const value = el.getAttribute(name)
      return value ? ` ${name}="${value.slice(0, 120).replace(/"/g, "'")}"` : ''
    }).join('')
    push(`<${tag}${attrs}>`)
    for (const child of el.childNodes) walk(child, depth + 1)
    push(`</${tag}>`)
  }
  walk(start, 0)
  return out.join('').slice(0, SKELETON_MAX_CHARS)
}
