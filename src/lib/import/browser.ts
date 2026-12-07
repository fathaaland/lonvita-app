import type { Browser, BrowserContext, Page, Request, Route } from 'playwright-core'

import { logger, serializeError } from '@/lib/logger'

import { IMPORT_LIMITS, IMPORT_USER_AGENT } from './contracts'
import { fetchForBrowser, ImportFetchError } from './fetch'

/**
 * Reading a page the way a person sees it in a browser — for obec webs whose calendar a script fills
 * in, that show the next events only after "Načíst další", or that spread them over pages. Headless
 * Chromium in the worker (playwright-core); the code decides where to scroll and what to click, the
 * AI only ever reads the text that comes out (lib/import/pipeline).
 *
 * The browser itself never touches the network: every request it makes is made by us instead
 * (fetchForBrowser) — the public internet only, our User-Agent, the size cap, the site's robots.txt
 * for pages and data. Pictures, fonts and media aren't loaded at all, scripts only from the site
 * itself and the common library CDNs (no trackers, no ads), frames and service workers not at all.
 */

export type RenderedPage = {
  url: string
  html: string
  /** The JSON the page loaded its content from (its own API) — only on the first page, and only the
   * site's own: read for events as they are (lib/import/api-events), exact and with no AI to pay. */
  data?: { url: string; json: string }[]
}

export type RenderOptions = {
  /** Scroll the list to its end, click "Načíst další", follow its pagination. Off: the page as it
   * loads (an event's own page). */
  expand?: boolean
  /** The site's operator let us in past its robots.txt (pipeline waiveRobotsFor). */
  ignoreRobots?: boolean
  /** The last day (YYYY-MM-DD) events are taken up to: once the list shows dates past it, nothing more
   * is clicked or followed — the rest would only be read (and paid for) to be thrown away. */
  until?: string
}

export type PageRenderer = {
  /** The page and, expanded, the further pages of its list — null when there's no browser here. */
  render: (url: string, options?: RenderOptions) => Promise<RenderedPage[] | null>
  close: () => Promise<void>
}

/** Where the libraries pages load their calendars with come from — scripts from anywhere else that
 * isn't the site itself are left out. */
const SCRIPT_CDNS =
  /(?:^|\.)(?:cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|unpkg\.com|ajax\.googleapis\.com|code\.jquery\.com|stackpath\.bootstrapcdn\.com|maxcdn\.bootstrapcdn\.com|cdn\.datatables\.net)$/i

/** What a page doesn't need loaded for its text — and we don't want to pay the bandwidth for. */
const SKIPPED_TYPES = new Set(['image', 'media', 'font', 'websocket', 'eventsource', 'manifest', 'texttrack', 'beacon', 'ping', 'other'])

/** "Načíst další", "Zobrazit více akcí", "Load more" — never "starší" (past events). */
const LOAD_MORE =
  /^(?:(?:načíst|nahrát|zobrazit|ukázat|zobraz)\s+(?:další|více|dalších|vše|všechny)|(?:další|více)\s+(?:akc|událost|termín|příspěvk|položek)|load more|show more|more events)|^(?:více|další)\s*[›»…+]?$/i

/** A list's link to its next page — or a calendar's to its next month. */
const NEXT_PAGE = /^(?:další(?:\s+stránka)?|následující(?:\s+stránka|\s+měsíc)?|další\s+měsíc|novější|next|›|»|→|>|>>)$/i

/** JSON responses of the site's own API kept for reading — so many, of so much each. */
const MAX_API_RESPONSES = 8
const MAX_API_RESPONSE_CHARS = 1_000_000
/** Dates past the window seen on the list before it counts as reaching beyond it — one stray date
 * (a footer's, a notice's) doesn't stop it. */
const DATES_PAST_WINDOW = 3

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

/** The browser of one job: launched on the first page that needs it, closed when the job ends. */
export function createPageRenderer({
  checkRobots,
}: {
  /** Throws when the site's robots.txt keeps us out (fetch assertRobotsAllow). */
  checkRobots: (url: string) => Promise<void>
}): PageRenderer {
  let launching: Promise<Browser | null> | null = null
  let unavailable = false

  const browser = () => {
    launching ??= launch().then((b) => {
      if (!b) unavailable = true
      return b
    })
    return launching
  }

  return {
    render: async (url, options = {}) => {
      if (unavailable || process.env.IMPORT_BROWSER === 'off') return null
      const b = await browser()
      if (!b) return null
      const context = await b.newContext({
        userAgent: IMPORT_USER_AGENT,
        locale: 'cs-CZ',
        timezoneId: 'Europe/Prague',
        serviceWorkers: 'block',
        acceptDownloads: false,
        javaScriptEnabled: true,
        viewport: { width: 1280, height: 1600 },
      })
      try {
        return await renderIn(context, url, options, checkRobots)
      } finally {
        await context.close().catch(() => {})
      }
    },
    close: async () => {
      const b = launching ? await launching : null
      launching = null
      await b?.close().catch(() => {})
    },
  }
}

const PAGE_METHODS_OWN = new Set(['GET', 'HEAD', 'POST'])
const PAGE_METHODS_OTHER = new Set(['GET', 'HEAD'])
const CREDENTIAL_HEADERS = new Set(['authorization', 'cookie', 'proxy-authorization'])

async function launch(): Promise<Browser | null> {
  try {
    const { chromium } = await import('playwright-core')
    return await chromium.launch({
      headless: true,
      // Only what Chromium needs to run — never the worker's secrets (DATABASE_URI, API keys).
      env: {
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: process.env.HOME ?? '/tmp',
        ...(process.env.PLAYWRIGHT_BROWSERS_PATH
          ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }
          : {}),
      },
      args: ['--disable-dev-shm-usage', '--disable-gpu', '--disable-extensions', '--mute-audio'],
      timeout: 30_000,
    })
  } catch (error) {
    logger.warn('Import browser not available — pages read without it', {
      event: 'import.browser_unavailable',
      ...serializeError(error),
    })
    return null
  }
}

async function renderIn(
  context: BrowserContext,
  url: string,
  { expand = false, ignoreRobots = false, until }: RenderOptions,
  checkRobots: (url: string) => Promise<void>,
): Promise<RenderedPage[]> {
  const deadline = Date.now() + IMPORT_LIMITS.browserPageTimeoutMs
  let requests = 0
  let inFlight = 0
  let lastActivity = Date.now()
  let blockedMain: ImportFetchError | null = null
  const data: { url: string; json: string }[] = []
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)

  const mayLoad = async (request: Request): Promise<boolean> => {
    const target = request.url()
    if (!/^https?:/i.test(target)) return false
    const type = request.resourceType()
    if (SKIPPED_TYPES.has(type)) return false
    if (request.frame() !== page.mainFrame()) return false
    const own = sameSite(target, url)
    if (type === 'script') return own || SCRIPT_CDNS.test(new URL(target).hostname)
    if (type === 'stylesheet') return own
    if (type === 'document' || type === 'xhr' || type === 'fetch') {
      // Reading, not acting: the page's own site may also POST (a search form, an API that takes
      // its filter as a body), any other site only GET or HEAD. Without that a source page could
      // have the worker send DELETE or POST to anyone from our address (security report 7. 12.).
      const method = request.method().toUpperCase()
      if (!(own ? PAGE_METHODS_OWN : PAGE_METHODS_OTHER).has(method)) return false
      if (!(ignoreRobots && own)) await checkRobots(target)
      return true
    }
    return false
  }

  await page.route('**/*', async (route: Route) => {
    const request = route.request()
    if (++requests > IMPORT_LIMITS.browserRequestsPerPage || Date.now() > deadline) {
      return route.abort('blockedbyclient').catch(() => {})
    }
    inFlight++
    lastActivity = Date.now()
    try {
      if (!(await mayLoad(request))) {
        await route.abort('blockedbyclient')
        return
      }
      const own = sameSite(request.url(), url)
      const headers = await request.allHeaders()
      // Credentials stay with the site they belong to.
      if (!own) for (const name of Object.keys(headers)) if (CREDENTIAL_HEADERS.has(name.toLowerCase())) delete headers[name]
      const response = await fetchForBrowser(request.url(), {
        method: request.method(),
        headers,
        body: own ? request.postDataBuffer() : null,
      })
      const type = request.resourceType()
      if (
        expand &&
        (type === 'xhr' || type === 'fetch') &&
        response.status < 300 &&
        data.length < MAX_API_RESPONSES &&
        sameSite(request.url(), url) &&
        /json/i.test(Object.entries(response.headers).find(([name]) => name.toLowerCase() === 'content-type')?.[1] ?? '') &&
        response.body.length <= MAX_API_RESPONSE_CHARS
      ) {
        data.push({ url: request.url(), json: response.body.toString('utf8') })
      }
      await route.fulfill({ status: response.status, headers: response.headers, body: response.body })
    } catch (error) {
      if (request.isNavigationRequest() && error instanceof ImportFetchError) blockedMain = error
      await route.abort('blockedbyclient').catch(() => {})
    } finally {
      inFlight--
      lastActivity = Date.now()
    }
  })

  /** Until the page's requests have died down — or the time is up. */
  const settle = async (maxMs = 4_000) => {
    const until = Math.min(Date.now() + maxMs, deadline)
    await page.waitForTimeout(250)
    while (Date.now() < until) {
      if (inFlight === 0 && Date.now() - lastActivity > 400) return
      await page.waitForTimeout(100)
    }
  }

  const open = async (target: string) => {
    blockedMain = null
    const response = await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch((error) => {
      if (blockedMain) throw blockedMain
      throw error
    })
    if (blockedMain) throw blockedMain
    if (response && response.status() >= 400) {
      throw new ImportFetchError(`Stránka vrátila chybu ${response.status()}.`, 'http_error', response.status())
    }
    await settle(6_000)
  }

  await open(url)
  const pages: RenderedPage[] = []
  const visited = new Set<string>([page.url()])
  const pastWindow = async () => (until ? reachesPast(await page.evaluate<string>(BODY_TEXT), until) : false)
  for (let n = 0; ; n++) {
    if (expand) await expandList(page, settle, deadline, pastWindow)
    pages.push({ url: page.url(), html: await page.content(), ...(n === 0 && data.length > 0 ? { data: [...data] } : {}) })
    if (!expand || n + 1 >= IMPORT_LIMITS.listPagesPerRun || Date.now() > deadline) break
    if (await pastWindow()) break
    const next = await nextPageOf(page)
    if (!next || visited.has(next) || !sameSite(next, url)) break
    visited.add(next)
    try {
      await open(next)
    } catch (error) {
      logger.info('Next list page not read', { event: 'import.next_page_unreadable', url: next, ...serializeError(error) })
      break
    }
  }
  return pages
}

// What runs inside the page is plain JavaScript in strings: tsx (the worker runs from source) wraps
// named functions in a `__name` helper that exists in Node, not in the page.

const SCROLL_TO_END = 'window.scrollTo(0, document.body.scrollHeight); document.body.scrollHeight'
const TEXT_LENGTH = '(document.body && document.body.innerText.length) || 0'
const BODY_TEXT = '(document.body && document.body.innerText) || ""'

const DAY_MONTH_YEAR = /\b(\d{1,2})\.\s?(\d{1,2})\.(?:\s?(\d{4}))?/g
const ISO_DATE = /\b(\d{4})-(\d{2})-(\d{2})\b/g

/**
 * Whether `text` (a list as it's shown) already reaches past `until`: DATES_PAST_WINDOW of its dates
 * lie beyond it. "12. 3." without a year is this year's, or next year's when that day has gone by.
 */
export function reachesPast(text: string, until: string, today: Date = new Date()): boolean {
  const year = today.getUTCFullYear()
  const todayKey = today.toISOString().slice(0, 10)
  const key = (y: number, m: number, d: number) =>
    m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null
  const past = new Set<string>()
  for (const match of text.matchAll(DAY_MONTH_YEAR)) {
    const d = Number(match[1])
    const m = Number(match[2])
    let date = key(match[3] ? Number(match[3]) : year, m, d)
    if (date && !match[3] && date < todayKey) date = key(year + 1, m, d)
    if (date && date > until) past.add(date)
  }
  for (const match of text.matchAll(ISO_DATE)) {
    const date = key(Number(match[1]), Number(match[2]), Number(match[3]))
    if (date && date > until) past.add(date)
  }
  return past.size >= DATES_PAST_WINDOW
}

/** Marks the first visible "Načíst další" (a button, or a link going nowhere — a link to another page
 * is the list's pagination, followed on its own) and returns its mark. */
const MARK_LOAD_MORE = `(function () {
  var pattern = new RegExp(${JSON.stringify(LOAD_MORE.source)}, 'i')
  var all = Array.prototype.slice.call(document.querySelectorAll('button, a, [role="button"]'))
  for (var i = 0; i < all.length; i++) {
    var el = all[i]
    if (el.dataset.lonvitaMore) continue
    var text = (el.innerText || el.getAttribute('aria-label') || '').trim()
    if (!text || text.length > 40 || !pattern.test(text)) continue
    var rect = el.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) continue
    var href = el.tagName === 'A' ? el.getAttribute('href') : null
    if (href && href !== '#' && href.indexOf('javascript:') !== 0) continue
    var id = String(Date.now())
    el.dataset.lonvitaMore = id
    return id
  }
  return null
})()`

/** The list's next page — rel="next", or a pagination's (a calendar's) "Další", "›", "»". */
const FIND_NEXT_PAGE = `(function () {
  var pattern = new RegExp(${JSON.stringify(NEXT_PAGE.source)}, 'i')
  function absolute(href) {
    if (!href || href.charAt(0) === '#' || href.indexOf('javascript:') === 0) return null
    try {
      var url = new URL(href, location.href)
      url.hash = ''
      return /^https?:$/.test(url.protocol) ? url.toString() : null
    } catch (e) { return null }
  }
  var rel = document.querySelector('a[rel~="next"], link[rel~="next"]')
  var viaRel = absolute(rel && rel.getAttribute('href'))
  if (viaRel) return viaRel
  var scopes = document.querySelectorAll('.pagination, .nav-links, .pager, .page-numbers, [class*="paginat"], [class*="strankovani"], nav[aria-label], [class*="calendar"], [class*="kalendar"], [class*="month"]')
  for (var i = 0; i < scopes.length; i++) {
    var links = scopes[i].querySelectorAll('a')
    for (var j = 0; j < links.length; j++) {
      var a = links[j]
      var text = (a.innerText || a.getAttribute('aria-label') || a.getAttribute('title') || '').trim()
      if (pattern.test(text) || a.classList.contains('next')) {
        var url = absolute(a.getAttribute('href'))
        if (url) return url
      }
    }
  }
  return null
})()`

/** The whole list on this page: scrolled to its end while it grows, "Načíst další" clicked while it
 * brings more. */
async function expandList(
  page: Page,
  settle: (maxMs?: number) => Promise<void>,
  deadline: number,
  pastWindow: () => Promise<boolean>,
) {
  const length = () => page.evaluate<number>(TEXT_LENGTH)
  let last = -1
  for (let i = 0; i < IMPORT_LIMITS.scrollSteps && Date.now() < deadline; i++) {
    if (await pastWindow()) return
    const height = await page.evaluate<number>(SCROLL_TO_END)
    await settle(2_500)
    if (height === last) break
    last = height
  }
  for (let i = 0; i < IMPORT_LIMITS.loadMoreClicks && Date.now() < deadline; i++) {
    if (await pastWindow()) return
    const marked = await page.evaluate<string | null>(MARK_LOAD_MORE)
    if (!marked) break
    const before = await length()
    await page.locator(`[data-lonvita-more="${marked}"]`).click({ timeout: 5_000 }).catch(() => {})
    await settle(4_000)
    await page.evaluate(SCROLL_TO_END).catch(() => {})
    if ((await length()) <= before) break
  }
}

async function nextPageOf(page: Page): Promise<string | null> {
  return page.evaluate<string | null>(FIND_NEXT_PAGE)
}
