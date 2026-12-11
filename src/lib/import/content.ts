import { parse, type HTMLElement } from 'node-html-parser'

import { htmlToText } from './html'
import { eventLinesOf } from './normalize'

/**
 * What of a page is worth the AI's tokens: its main content — the event list, or the event's own text
 * — without the site's menus, sidebars, footers and "news" boxes around it. Picked like Readability
 * does: the page's own landmarks (`main`, `[role=main]`, a lone `article`) and the usual content
 * containers of Czech obec webs, scored by how much text they hold that isn't links. Always checked
 * against the dates: a pick without the page's dated lines (eventLinesOf) — or with too few of them on
 * a list — is thrown away and the whole page read, as before.
 */

const CONTENT_SELECTORS = [
  'main',
  '[role="main"]',
  '#content',
  '#main',
  '#main-content',
  '#obsah',
  '.content',
  '.main-content',
  '.page-content',
  '.entry-content',
  '.post-content',
  '.article-content',
  '.obsah',
  '.col-main',
]

/** Containers of the site around the content — never a pick, nor inside one. */
const CHROME = 'nav, header, footer, aside'

const datedLineCount = (text: string): number => {
  const lines = eventLinesOf(text)
  return lines ? lines.split('\n').length : 0
}

/** Text that isn't a link's, the Readability way: what's left once link-heavy boxes are discounted. */
function scoreOf(element: HTMLElement): number {
  const text = element.textContent.replace(/\s+/g, ' ').trim().length
  if (text === 0) return 0
  const linkText = element
    .querySelectorAll('a')
    .reduce((sum, a) => sum + a.textContent.replace(/\s+/g, ' ').trim().length, 0)
  return text * (1 - Math.min(0.9, linkText / text))
}

function candidatesOf(root: HTMLElement): HTMLElement[] {
  const found = new Set<HTMLElement>()
  // A lone <article> is the page's content; several are the items of a list — their container is.
  const articles = root.querySelectorAll('article').filter((a) => !a.closest(CHROME))
  if (articles.length === 1) found.add(articles[0])
  for (const selector of CONTENT_SELECTORS) {
    for (const element of root.querySelectorAll(selector)) {
      if (element.closest(CHROME) && element.tagName !== 'MAIN') continue
      found.add(element)
    }
  }
  return [...found]
}

/**
 * The page's main content as text for the AI — `[url]` links and `<time datetime>` kept
 * (htmlToText). `list`: a list of events — the pick must keep at least half of the page's dated
 * lines, or the whole page is read (a "Nejbližší akce" box next to a news article isn't the list).
 */
export function mainContentText(html: string, pageUrl: string, { list = false }: { list?: boolean } = {}): string {
  const whole = htmlToText(html, pageUrl)
  let root: HTMLElement
  try {
    root = parse(html, { comment: false })
  } catch {
    return whole
  }
  const candidates = candidatesOf(root)
  if (candidates.length === 0) return whole
  const best = candidates
    .map((element) => ({ element, score: scoreOf(element) }))
    .sort((a, b) => b.score - a.score)[0]
  if (!best || best.score === 0) return whole
  const picked = htmlToText(best.element.outerHTML, pageUrl)
  const pickedDates = datedLineCount(picked)
  if (pickedDates === 0) return whole
  if (list && pickedDates < datedLineCount(whole) / 2) return whole
  return picked
}

// --- When the browser is needed -------------------------------------------------------------

/** The marks of a page whose content a script fills in once it runs — its list a template here. */
const BROWSER_TEMPLATE = /\s(?:data-bind|v-for|v-if|ng-repeat|ng-if|x-for|x-data)=|<div id="(?:root|app|__next)">\s*<\/div>/i

export const rendersInBrowser = (html: string): boolean => BROWSER_TEMPLATE.test(html)

/** A page this short as the server sends it is most likely filled in by a script. */
export const THIN_PAGE_CHARS = 300

/** "Načíst další", "Zobrazit více akcí", "Load more" — a list that grows when clicked. */
const LOAD_MORE =
  /^(?:(?:načíst|nahrát|zobrazit|ukázat|zobraz)\s+(?:další|více|dalších|vše|všechny)|(?:další|více)\s+(?:akc|událost|termín|příspěvk|položek)|load more|show more|more events)/i
/** A list's link to its next page. */
const NEXT_PAGE = /^(?:další(?:\s+stránka)?|následující(?:\s+stránka)?|další\s+měsíc|novější|next|›|»|→|>>)$/i
const PAGE_PARAM = /[?&](?:page|strana|stranka|paged|p|pg|offset|start)=2(?:&|$)|\/page\/2\/?$|\/strana-2\/?$/i

/** Whether the list goes on past what the server sent — a "Načíst další" button, or further pages. */
export function showsMore(html: string): boolean {
  let root: HTMLElement
  try {
    root = parse(html, { comment: false })
  } catch {
    return false
  }
  if (root.querySelector('link[rel="next"], a[rel="next"], .pagination, .pager, .paging, .strankovani')) return true
  for (const element of root.querySelectorAll('a, button')) {
    const text = element.textContent.replace(/\s+/g, ' ').trim()
    if (text && (LOAD_MORE.test(text) || NEXT_PAGE.test(text))) return true
    const href = element.getAttribute('href')
    if (href && PAGE_PARAM.test(href)) return true
  }
  return false
}

/**
 * Whether a page has to go through the browser to be read: a script fills it in, it's next to nothing
 * as sent (or names no date at all), or its list goes on — "Načíst další", further pages. Anything
 * else is read as the server sent it: no browser started, no time and memory spent.
 */
export function needsBrowser(html: string, staticText: string): boolean {
  if (rendersInBrowser(html)) return true
  if (staticText.length < THIN_PAGE_CHARS) return true
  if (!eventLinesOf(staticText)) return true
  return showsMore(html)
}
