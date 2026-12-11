// @vitest-environment node
import { getPayload, Payload } from 'payload'
import config from '@/payload.config'

import { describe, it, beforeAll, afterAll, expect, vi } from 'vitest'

// Nothing here reaches the network: the pipeline, the discovery and the worker get fake fetch and AI.
vi.mock('@/lib/queue/queues', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/queue/queues')>()),
  enqueueImportEvents: vi.fn(async () => undefined),
  enqueueEmail: vi.fn(async () => undefined),
  enqueueSms: vi.fn(async () => undefined),
  getQueue: vi.fn(() => ({ getJob: async () => undefined })),
  getEmailQueue: vi.fn(() => ({ getJob: async () => undefined })),
}))

import { asAdapter, runAdapter, validateAdapter, type SourceAdapter } from '@/lib/import/adapter'
import type { ExtractedEvent } from '@/lib/import/contracts'
import { mainContentText, needsBrowser } from '@/lib/import/content'
import { parseCzechDate, parseCzechDateTime, parseCzechTime } from '@/lib/import/czech-dates'
import { discoverSources, FREE_LABEL, METERED_LABEL } from '@/lib/import/discover'
import { discoverSourcesFor } from '@/lib/import/discover-run'
import { ImportFetchError, type FetchedResource } from '@/lib/import/fetch'
import { extractMicrodataEvents, feedEvents } from '@/lib/import/html'
import { loadImportContext, readUrl, storeCandidates, type ImportDeps } from '@/lib/import/pipeline'
import { addDays, pragueToday } from '@/lib/import/time'
import { approveCandidate } from '@/lib/import/approve'
import { countScrapingRuns } from '@/lib/billing/scraping-runs'
import { recordUsageEvent } from '@/lib/usage/record-usage'
import type { User } from '@/payload-types'

import { processImportEventsJob } from '../../worker/src/processors/import-events.processor'

const STAMP = Date.now()
const today = pragueToday()
const inDays = (n: number) => addDays(today, n)
/** "20. 12. 2026" — as Czech pages write it. */
const czech = (date: string) => {
  const [y, m, d] = date.split('-').map(Number)
  return `${d}. ${m}. ${y}`
}

const html = (body: string): FetchedResource['body'] => Buffer.from(body)
const page = (url: string, body: string, contentType = 'text/html; charset=utf-8'): FetchedResource => ({
  url,
  contentType,
  body: html(body),
})

const noDetails = async () => ({
  locationName: null,
  address: null,
  startTime: null,
  endTime: null,
  description: null,
  isPaid: null,
  priceCzk: null,
})

describe('Import — Czech dates and times read without the AI', () => {
  const ref = '2026-12-11'
  it('reads the usual ways a date is written — the year left out is the nearest one', () => {
    expect(parseCzechDate('Pá 20. 12. 2026', ref)?.start).toBe('2026-12-20')
    expect(parseCzechDate('20.12.', ref)?.start).toBe('2026-12-20')
    // Over a month back: next year's.
    expect(parseCzechDate('5. 1.', ref)?.start).toBe('2027-01-05')
    expect(parseCzechDate('pátek 20. prosince', ref)?.start).toBe('2026-12-20')
    expect(parseCzechDate('3. července 2027', ref)?.start).toBe('2027-07-03')
    expect(parseCzechDate('2026-12-24', ref)?.start).toBe('2026-12-24')
    expect(parseCzechDate('20.–22. 12. 2026', ref)).toMatchObject({ start: '2026-12-20', end: '2026-12-22' })
    expect(parseCzechDate('30. 12. – 2. 1.', ref)).toMatchObject({ start: '2026-12-30', end: '2027-01-02' })
    expect(parseCzechDate('31. 2. 2027', ref)).toBeNull()
    expect(parseCzechDate('bez data', ref)).toBeNull()
  })

  it('reads times — never a date as one', () => {
    expect(parseCzechTime('od 18:00')).toEqual({ start: '18:00', end: null })
    expect(parseCzechTime('18.30 hod.')).toEqual({ start: '18:30', end: null })
    expect(parseCzechTime('13:00 – 17:00')).toEqual({ start: '13:00', end: '17:00' })
    expect(parseCzechTime('začátek v 19 hodin')).toEqual({ start: '19:00', end: null })
    expect(parseCzechTime('20.12.')).toEqual({ start: null, end: null })
    expect(parseCzechDateTime('20. 12. 2026, 18:00 – 20:00', ref)).toEqual({
      start: { date: '2026-12-20', time: '18:00' },
      end: { date: '2026-12-20', time: '20:00' },
    })
    expect(parseCzechDateTime('2026-12-20T19:30', ref)?.start).toEqual({ date: '2026-12-20', time: '19:30' })
  })
})

describe('Import — the main content goes to the AI, the browser only when needed', () => {
  const url = 'https://obec.test/akce'
  const list =
    '<html><body><nav><a href="/">Domů</a><a href="/akce">Akce</a></nav>' +
    '<aside><h3>Počasí</h3><p>Dnes 3 °C</p><p>Úřední deska: vyhláška ze 3. 12.</p></aside>' +
    '<main><h1>Kalendář akcí</h1>' +
    `<div class="ev"><a href="/akce/koncert">Vánoční koncert</a> <time datetime="${inDays(9)}T18:00">${czech(inDays(9))}</time> Kostel sv. Jakuba ${'program '.repeat(30)}</div>` +
    `<div class="ev"><a href="/akce/jarmark">Jarmark</a> ${czech(inDays(10))} 9:00 Náměstí ${'stánky '.repeat(30)}</div>` +
    '</main><footer>© Obec 2026, aktualizováno 1. 12.</footer></body></html>'

  it('keeps the list with its links and machine dates — not the menu, the sidebar or the footer', () => {
    const text = mainContentText(list, url, { list: true })
    expect(text).toContain('Vánoční koncert [https://obec.test/akce/koncert]')
    expect(text).toContain(`(${inDays(9)}T18:00)`)
    expect(text).not.toContain('Počasí')
    expect(text).not.toContain('Úřední deska')
    expect(text).not.toContain('aktualizováno')
  })

  it('falls back to the whole page when the pick holds no dates', () => {
    const odd = `<main><p>Vítejte na webu obce.</p></main><div class="x"><p>${czech(inDays(5))} Hasičský ples v sokolovně</p></div>`
    expect(mainContentText(odd, url, { list: true })).toContain('Hasičský ples')
  })

  it('reads a full list as the server sent it — the browser only for a script, a thin page or "Načíst další"', async () => {
    const context = { municipalityName: 'Test', categoryNames: [] }
    const render = vi.fn<NonNullable<ImportDeps['renderPage']>>(async (u) => [{ url: u, html: list }])
    const ai = vi.fn<ImportDeps['extractWithAi']>(async () => [])
    const deps = (body: string): ImportDeps => ({
      fetchUrl: async (u) => page(u, body),
      extractWithAi: ai,
      extractDetailsWithAi: noDetails,
      renderPage: render,
      aiAvailable: () => true,
      geocode: async () => null,
      now: () => new Date(),
    })
    await readUrl(url, { aiContext: context }, deps(list))
    expect(render).not.toHaveBeenCalled()
    // What the AI got is the main content only.
    expect((ai.mock.calls[0][0] as { text: string }).text).not.toContain('Počasí')

    const more = list.replace('</main>', '<button>Načíst další akce</button></main>')
    expect(needsBrowser(more, mainContentText(more, url, { list: true }))).toBe(true)
    await readUrl(url, { aiContext: context }, deps(more))
    expect(render).toHaveBeenCalledTimes(1)

    await readUrl(url, { aiContext: context }, deps('<div id="app"></div><script src="/app.js"></script>'))
    expect(render).toHaveBeenCalledTimes(2)
  })
})

describe('Import — more calendars read with no AI', () => {
  const context = { municipalityName: 'Test', categoryNames: [] }
  const neverAi: ImportDeps['extractWithAi'] = async () => {
    throw new Error('the AI must not be asked')
  }
  const depsFor = (pages: Record<string, FetchedResource>, seen: string[] = []): ImportDeps => ({
    fetchUrl: async (url) => {
      seen.push(url)
      const found = Object.entries(pages).find(([prefix]) => url.startsWith(prefix))
      if (!found) throw new ImportFetchError('404', 'http_error', 404)
      return { ...found[1], url }
    },
    extractWithAi: neverAi,
    extractDetailsWithAi: noDetails,
    aiAvailable: () => true,
    geocode: async () => null,
    now: () => new Date(),
  })

  it('reads schema.org Events declared in Microdata', async () => {
    const markup =
      '<div itemscope itemtype="https://schema.org/MusicEvent">' +
      '<h2 itemprop="name">Koncert ZUŠ</h2>' +
      `<time itemprop="startDate" datetime="${inDays(6)}T17:00">${czech(inDays(6))}</time>` +
      '<div itemprop="location" itemscope itemtype="https://schema.org/Place"><span itemprop="name">Kulturní dům</span>' +
      '<div itemprop="address" itemscope itemtype="https://schema.org/PostalAddress"><span itemprop="streetAddress">Náměstí 1</span><span itemprop="addressLocality">Obec</span></div></div>' +
      '<img itemprop="image" src="/foto/koncert.jpg" alt="">' +
      '<meta itemprop="maximumAttendeeCapacity" content="150">' +
      '<a itemprop="url" href="/akce/koncert-zus">Více</a></div>'
    expect(extractMicrodataEvents(markup, 'https://obec.test/')).toEqual([
      expect.objectContaining({
        title: 'Koncert ZUŠ',
        start: { date: inDays(6), time: '17:00' },
        locationName: 'Kulturní dům',
        address: 'Náměstí 1, Obec',
        detailUrl: 'https://obec.test/akce/koncert-zus',
        imageUrl: 'https://obec.test/foto/koncert.jpg',
        capacity: 150,
      }),
    ])
    const read = await readUrl('https://obec.test/', { aiContext: context }, depsFor({ 'https://obec.test/': page('', markup) }))
    expect(read.format).toBe('microdata')
    expect(read.events).toHaveLength(1)
  })

  it('reads The Events Calendar of a WordPress web from its JSON — on the same site, through the import fetch', async () => {
    const seen: string[] = []
    const wp = '<html><head><meta name="generator" content="WordPress 6.7"></head><body><p>Akce spolku</p></body></html>'
    const json = JSON.stringify({
      events: [
        {
          id: 41,
          title: 'Masopust &#8211; průvod',
          description: '<p>Průvod masek obcí.</p>',
          url: 'https://spolek.test/udalost/masopust/',
          start_date: `${inDays(8)} 14:00:00`,
          end_date: `${inDays(8)} 18:00:00`,
          all_day: false,
          cost: 'Zdarma',
          image: { url: 'https://spolek.test/wp-content/uploads/masopust.jpg' },
          venue: { venue: 'Náves', address: 'Náves 1', city: 'Obec', geo_lat: 49.5, geo_lng: 15.9 },
        },
      ],
    })
    const read = await readUrl(
      'https://spolek.test/program/',
      { aiContext: context },
      depsFor(
        {
          'https://spolek.test/wp-json/tribe/events/v1/events': page('', json, 'application/json'),
          'https://spolek.test/program/': page('', wp),
        },
        seen,
      ),
    )
    expect(read.format).toBe('wordpress')
    expect(read.events[0]).toMatchObject({
      title: 'Masopust – průvod',
      start: { date: inDays(8), time: '14:00' },
      end: { date: inDays(8), time: '18:00' },
      locationName: 'Náves',
      address: 'Náves 1, Obec',
      isPaid: false,
      externalId: 'tribe:41',
      imageUrl: 'https://spolek.test/wp-content/uploads/masopust.jpg',
    })
    expect(seen.every((u) => u.startsWith('https://spolek.test/'))).toBe(true)
  })

  it('reads RSS items that carry their own event dates (ev:, xCal) — other feeds still go to the AI', async () => {
    const rss =
      '<?xml version="1.0"?><rss version="2.0" xmlns:ev="http://purl.org/rss/1.0/modules/event/"><channel>' +
      `<item><title>Beseda s cestovatelem</title><link>https://knihovna.test/beseda</link><ev:startdate>${inDays(4)}T18:00:00</ev:startdate><ev:location>Knihovna</ev:location></item>` +
      `<item><title>Dílna</title><link>https://knihovna.test/dilna</link><xcal:dtstart>${inDays(5).replace(/-/g, '')}T100000</xcal:dtstart></item>` +
      '</channel></rss>'
    expect(feedEvents(rss, 'https://knihovna.test/rss').map((e) => [e.title, e.start])).toEqual([
      ['Beseda s cestovatelem', { date: inDays(4), time: '18:00' }],
      ['Dílna', { date: inDays(5), time: '10:00' }],
    ])
    const read = await readUrl(
      'https://knihovna.test/rss',
      { aiContext: context },
      depsFor({ 'https://knihovna.test/rss': page('', rss, 'application/rss+xml') }),
    )
    expect(read.format).toBe('feed_dated')
    expect(read.events[0].locationName).toBe('Knihovna')
  })
})

describe('Import — with the obec', () => {
  let payload: Payload
  let obec: { id: number; name: string }
  let admin: User
  const area = { lat: 49.5661, lng: 15.9403 }

  const event = (overrides: Partial<ExtractedEvent>): ExtractedEvent => ({
    title: 'Akce',
    description: 'Popis akce pro všechny.',
    start: { date: inDays(10), time: '18:00' },
    end: null,
    locationName: 'Sokolovna',
    address: null,
    detailUrl: null,
    categoryNames: [],
    isPaid: null,
    priceCzk: null,
    cancelled: false,
    externalId: null,
    ...overrides,
  })

  const deps = (overrides: Partial<ImportDeps> = {}): ImportDeps => ({
    fetchUrl: async () => {
      throw new ImportFetchError('offline', 'network')
    },
    extractWithAi: async () => [],
    extractDetailsWithAi: noDetails,
    aiAvailable: () => true,
    geocode: async () => ({ lat: area.lat + 0.001, lng: area.lng }),
    now: () => new Date(),
    ...overrides,
  })

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    obec = await payload.create({
      collection: 'municipalities',
      data: {
        name: `Levnější import ${STAMP}`,
        importAiEnabled: true,
        scrapingMaxSourcesOverride: 100,
        lat: area.lat,
        lng: area.lng,
        eventRadiusKm: 15,
        rulesForCreation: 'approved_organizers',
      },
      overrideAccess: true,
    })
    admin = await payload.create({
      collection: 'users',
      data: { email: `levnejsi-import-${STAMP}@test.local`, password: 'test1234', role: 'user' },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'user-roles',
      data: { user: admin.id, municipality: obec.id, role: 'municipality_admin' },
      overrideAccess: true,
    })
  })

  afterAll(async () => {
    await payload.delete({ collection: 'municipalities', id: obec.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'users', id: admin.id, overrideAccess: true }).catch(() => {})
  })

  const store = async (events: ExtractedEvent[], importDeps: ImportDeps, readPosters = false) => {
    const context = (await loadImportContext(payload, obec.id))!
    return storeCandidates(
      payload,
      {
        municipality: context.municipality,
        events,
        origin: 'text',
        originLabel: null,
        sourceId: null,
        requestedBy: admin.id,
        readPosters,
      },
      importDeps,
    )
  }

  it("opens an event's page whenever anything of the event form is left unfilled — its poster only for a time or place still missing", async () => {
    const opened: string[] = []
    const posters: string[] = []
    const detailPage = (title: string) =>
      `<html><head><meta property="og:image" content="https://obec.test/plakat-${title}.jpg"></head><body><article><h1>${title}</h1><p>Akce v obci.</p></article></body></html>`
    const importDeps = deps({
      fetchUrl: async (url) => {
        if (url.endsWith('.jpg')) {
          const sharp = (await import('sharp')).default
          return {
            url,
            contentType: 'image/jpeg',
            body: await sharp({ create: { width: 400, height: 600, channels: 3, background: '#c33' } })
              .jpeg()
              .toBuffer(),
          }
        }
        opened.push(url)
        return page(url, detailPage(url.split('/').pop()!))
      },
      extractDetailsWithAi: async (_text, e) => ({
        ...(await noDetails()),
        description: `Popis ${e.title} z jeho stránky.`,
        // The page states the place of one, nothing of the time of the other.
        locationName: e.title === 'Bez-mista' ? 'Hasičská zbrojnice' : null,
      }),
      extractPosterWithAi: async (_image, e) => {
        posters.push(e.title)
        return { ...(await noDetails()), startTime: '19:00' }
      },
    })
    await store(
      [
        // Named, timed, placed, described and priced on the list — still opened: the picture, the
        // accessibility and the capacity no list gives. Time and place known — no poster.
        event({
          title: 'Uplna',
          detailUrl: 'https://obec.test/akce/Uplna',
          start: { date: inDays(11), time: '17:00' },
          categoryNames: ['Kultura'],
          isPaid: false,
        }),
        // No place: opened; the page gives it, the time was there — no poster.
        event({
          title: 'Bez-mista',
          locationName: null,
          detailUrl: 'https://obec.test/akce/Bez-mista',
          start: { date: inDays(12), time: '16:00' },
        }),
        // No time: opened; the page doesn't say it — the poster is read.
        event({ title: 'Bez-casu', detailUrl: 'https://obec.test/akce/Bez-casu', start: { date: inDays(13), time: null } }),
      ],
      importDeps,
      true,
    )
    expect(opened.sort()).toEqual([
      'https://obec.test/akce/Bez-casu',
      'https://obec.test/akce/Bez-mista',
      'https://obec.test/akce/Uplna',
    ])
    expect(posters).toEqual(['Bez-casu'])
  })

  it("keeps the picture, the accessibility and the capacity the event's page gives — and the event gets them on approval", async () => {
    const sharp = (await import('sharp')).default
    const category = await payload.create({
      collection: 'event-categories',
      data: { name: `Import obrázek ${STAMP}` },
      overrideAccess: true,
    })
    const detailUrl = 'https://obec.test/akce/koncert-s-plakatem'
    const importDeps = deps({
      fetchUrl: async (url) => {
        if (url.endsWith('.png')) {
          return {
            url,
            contentType: 'image/png',
            body: await sharp({ create: { width: 900, height: 600, channels: 3, background: '#3a6' } })
              .png()
              .toBuffer(),
          }
        }
        return page(
          url,
          '<html><head><meta property="og:image" content="/obrazky/koncert.png"></head><body><article><h1>Koncert</h1>' +
            '<p>Sál je bezbariérový, kapacita 120 míst.</p></article></body></html>',
        )
      },
      extractDetailsWithAi: async () => ({
        ...(await noDetails()),
        accessibilityTags: ['wheelchair_access', 'seating'],
        capacity: 120,
      }),
    })
    const result = await store(
      [
        event({
          title: `Koncert s plakátem ${STAMP}`,
          detailUrl,
          categoryNames: [`Import obrázek ${STAMP}`],
          isPaid: false,
          start: { date: inDays(15), time: '19:00' },
        }),
      ],
      importDeps,
    )
    expect(result.created).toBe(1)
    const candidate = await payload.findByID({
      collection: 'event-import-candidates',
      id: result.createdIds[0],
      depth: 0,
      overrideAccess: true,
    })
    expect(candidate.image).toEqual(expect.any(Number))
    expect(candidate.accessibilityTags).toEqual(['wheelchair_access', 'seating'])
    expect(candidate.capacity).toBe(120)
    const media = await payload.findByID({ collection: 'media', id: candidate.image as number, depth: 0, overrideAccess: true })
    expect(media.mimeType).toBe('image/jpeg')
    expect(media.alt).toBe(`Koncert s plakátem ${STAMP}`)

    const { eventId } = await approveCandidate(payload, admin, candidate.id)
    const created = await payload.findByID({ collection: 'events', id: eventId, depth: 0, overrideAccess: true })
    expect(created.image).toBe(candidate.image)
    expect(created.capacity).toBe(120)
    expect(created.accessibilityTags).toEqual(['wheelchair_access', 'seating'])
    await payload.delete({ collection: 'events', id: eventId, overrideAccess: true })
    await payload.delete({ collection: 'event-categories', id: category.id, overrideAccess: true })
  })

  it('takes the picture and the capacity from structured data, and skips a picture too small to be one', async () => {
    const sharp = (await import('sharp')).default
    const fetched: string[] = []
    const importDeps = deps({
      fetchUrl: async (url) => {
        fetched.push(url)
        return {
          url,
          contentType: 'image/png',
          body: await sharp({ create: { width: 64, height: 64, channels: 3, background: '#000' } })
            .png()
            .toBuffer(),
        }
      },
    })
    const result = await store(
      [event({ title: `Ikona ${STAMP}`, imageUrl: 'https://obec.test/ikona.png', capacity: 40 })],
      importDeps,
    )
    const candidate = await payload.findByID({
      collection: 'event-import-candidates',
      id: result.createdIds[0],
      depth: 0,
      overrideAccess: true,
    })
    expect(fetched).toEqual(['https://obec.test/ikona.png'])
    expect(candidate.image ?? null).toBeNull()
    expect(candidate.capacity).toBe(40)
  })

  describe('a learned adapter', () => {
    const url = 'https://adapter-obec.test/kalendar'
    const listHtml = (cls = 'event') =>
      '<html><body><nav><a href="/">Domů</a></nav><main><h1>Kalendář akcí</h1><div class="list">' +
      [
        ['Vánoční koncert', inDays(5), '18:00', 'Kostel'],
        ['Rozsvícení stromu', inDays(7), '17:00', 'Náves'],
        ['Silvestrovský běh', inDays(9), '10:00', 'Hřiště'],
        ['Tříkrálová sbírka', inDays(12), '9:00', 'Obecní úřad'],
      ]
        .map(
          ([title, date, time, place], i) =>
            `<div class="${cls}"><h3 class="title"><a href="/akce/${i}">${title}</a></h3><span class="date">${czech(date)} ${time}</span><span class="place">${place}</span></div>`,
        )
        .join('') +
      '</div></main></body></html>'
    const aiEvents = () => [
      event({ title: 'Vánoční koncert', start: { date: inDays(5), time: '18:00' }, locationName: 'Kostel' }),
      event({ title: 'Rozsvícení stromu', start: { date: inDays(7), time: '17:00' }, locationName: 'Náves' }),
      event({ title: 'Silvestrovský běh', start: { date: inDays(9), time: '10:00' }, locationName: 'Hřiště' }),
      event({ title: 'Tříkrálová sbírka', start: { date: inDays(12), time: '09:00' }, locationName: 'Obecní úřad' }),
    ]
    const selectors = (cls = 'event') => ({
      block: `.${cls}`,
      title: '.title',
      date: '.date',
      time: null,
      place: '.place',
      link: '.title a',
    })

    it('runs, checks out against the AI read — and wrong selectors are refused', () => {
      const adapter = asAdapter({ version: 1, ...selectors() })!
      const found = runAdapter(listHtml(), adapter, url)
      expect(found.map((e) => [e.title, e.start, e.locationName, e.detailUrl])).toEqual([
        ['Vánoční koncert', { date: inDays(5), time: '18:00' }, 'Kostel', 'https://adapter-obec.test/akce/0'],
        ['Rozsvícení stromu', { date: inDays(7), time: '17:00' }, 'Náves', 'https://adapter-obec.test/akce/1'],
        ['Silvestrovský běh', { date: inDays(9), time: '10:00' }, 'Hřiště', 'https://adapter-obec.test/akce/2'],
        ['Tříkrálová sbírka', { date: inDays(12), time: '09:00' }, 'Obecní úřad', 'https://adapter-obec.test/akce/3'],
      ])
      expect(validateAdapter([{ url, html: listHtml() }], adapter, aiEvents()).ok).toBe(true)
      // The page's heading for every block: nothing like the AI's events.
      const wrong = asAdapter({ version: 1, ...selectors(), title: 'h1', block: 'main' })!
      expect(validateAdapter([{ url, html: listHtml() }], wrong, aiEvents()).ok).toBe(false)
      expect(asAdapter({ version: 1, block: '}', title: '.t', date: '.d' })).toBeNull()
    })

    it('is learned on an AI read, read with no AI next time, and learned again when the page changes', async () => {
      const context = { municipalityName: obec.name, categoryNames: [] }
      let body = listHtml()
      const ai = vi.fn<ImportDeps['extractWithAi']>(async () => aiEvents())
      const suggest = vi.fn<NonNullable<ImportDeps['suggestAdapterWithAi']>>(async () => selectors())
      const readDeps = deps({ fetchUrl: async (u) => page(u, body), extractWithAi: ai, suggestAdapterWithAi: suggest })

      const first = await readUrl(url, { aiContext: context, learnAdapter: true }, readDeps)
      expect(first.format).toBe('html')
      const learned = first.adapter?.learned as SourceAdapter
      expect(learned).toMatchObject({ block: '.event', title: '.title' })
      expect(ai).toHaveBeenCalledTimes(1)

      const second = await readUrl(url, { aiContext: context, adapter: learned }, readDeps)
      expect(second.format).toBe('adapter')
      expect(second.adapter).toEqual({ used: true })
      expect(second.events).toHaveLength(4)
      expect(ai).toHaveBeenCalledTimes(1)

      // The web's new look: the adapter finds nothing, the AI reads it, new selectors are learned.
      body = listHtml('akce-polozka')
      suggest.mockResolvedValueOnce(selectors('akce-polozka'))
      const third = await readUrl(url, { aiContext: context, adapter: learned, previousHash: second.contentHash }, readDeps)
      expect(third.format).toBe('html')
      expect(ai).toHaveBeenCalledTimes(2)
      expect(third.adapter?.failed).toBe(true)
      expect(third.adapter?.learned).toMatchObject({ block: '.akce-polozka' })

      // Selectors that don't check out aren't kept.
      suggest.mockResolvedValueOnce({ ...selectors(), block: '.nikde' })
      const fourth = await readUrl(url, { aiContext: context, learnAdapter: true }, readDeps)
      expect(fourth.adapter?.learned).toBeNull()
    })

    it('on a source: learned in a run that is a read, used in a run that is not — the obec keeps its reads', async () => {
      const source = await payload.create({
        collection: 'event-sources',
        data: { municipality: obec.id, url: 'https://adapter-obec.test/program' },
        overrideAccess: true,
      })
      const year = { from: new Date(Date.now() - 86_400_000), to: new Date(Date.now() + 86_400_000) }
      const before = await countScrapingRuns(payload, obec.id, year.from, year.to)
      const meterCall = async (meter: ((u: never) => Promise<void>) | undefined, purpose: string) =>
        meter?.({
          purpose,
          model: 'claude-haiku-5-5',
          requestId: null,
          status: 'success',
          inputTokens: 1000,
          outputTokens: 100,
          cachedInputTokens: 0,
        } as never)
      const ai = vi.fn<ImportDeps['extractWithAi']>(async (_input, context) => {
        await meterCall(context.meter as never, 'events')
        return aiEvents()
      })
      const runDeps = deps({
        fetchUrl: async (u) => page(u, listHtml()),
        extractWithAi: ai,
        suggestAdapterWithAi: async (_s, _e, context) => {
          await meterCall(context.meter as never, 'adapter')
          return selectors()
        },
      })
      const run = () =>
        processImportEventsJob({ kind: 'source', sourceId: source.id, trigger: 'manual', requestedBy: admin.id }, {}, runDeps)

      await run()
      const learnedOn = await payload.findByID({ collection: 'event-sources', id: source.id, overrideAccess: true })
      expect(learnedOn.adapter).toMatchObject({ block: '.event' })
      expect(learnedOn.adapterVerifiedAt).toBeTruthy()
      expect(await countScrapingRuns(payload, obec.id, year.from, year.to)).toBe(before + 1)
      const adapterCall = await payload.find({
        collection: 'usage-events',
        where: { and: [{ eventSource: { equals: source.id } }, { operationType: { equals: 'event_import_adapter' } }] },
        overrideAccess: true,
      })
      expect(adapterCall.totalDocs).toBe(1)

      await run()
      expect(ai).toHaveBeenCalledTimes(1)
      const used = await payload.findByID({ collection: 'event-sources', id: source.id, overrideAccess: true })
      expect(used.format).toBe('adapter')
      expect(used.adapterFailures).toBe(0)
      expect(await countScrapingRuns(payload, obec.id, year.from, year.to)).toBe(before + 1)
    })
  })

  describe('discovery when a source is added', () => {
    it('finds the calendar the web points to — free — and a page with events, without any AI', async () => {
      const pages: Record<string, string> = {
        'https://obec-hledani.test/':
          '<html><body><nav><a href="/aktuality">Aktuality</a><a href="/uredni-deska">Úřední deska</a><a href="/kalendar-akci">Kalendář akcí</a><a href="/kultura">Kultura</a></nav><p>Vítejte</p></body></html>',
        'https://obec-hledani.test/kalendar-akci':
          '<html><head><title>Kalendář akcí</title></head><body><main><a href="/kalendar.ics">Odebírat kalendář (iCal)</a>' +
          `<p>${czech(inDays(3))} Koncert</p><p>${czech(inDays(4))} Výstava</p><p>${czech(inDays(5))} Ples</p></main></body></html>`,
        'https://obec-hledani.test/kultura': `<html><head><title>Kultura</title></head><body><main><p>${czech(inDays(6))} Divadlo</p><p>${czech(inDays(7))} Kino</p><p>${czech(inDays(8))} Beseda</p></main></body></html>`,
      }
      const pick = vi.fn(async () => [] as string[])
      const found = await discoverSources('obec-hledani.test', {
        fetchUrl: async (url) => {
          if (!pages[url]) throw new ImportFetchError('404', 'http_error', 404)
          return page(url, pages[url])
        },
        pickWithAi: pick,
        now: () => new Date(),
      })
      expect(found[0]).toMatchObject({
        url: 'https://obec-hledani.test/kalendar.ics',
        kind: 'ical',
        free: true,
        label: FREE_LABEL,
      })
      expect(found.map((f) => f.url)).toContain('https://obec-hledani.test/kultura')
      expect(found.find((f) => f.url.endsWith('/kultura'))?.label).toBe(METERED_LABEL)
      expect(found.length).toBeLessThanOrEqual(3)
      expect(pick).not.toHaveBeenCalled()
    })

    it('asks the AI only when nothing was found — on the ledger, never one of the reads', async () => {
      const home =
        '<html><body><nav><a href="/zivot">Život v obci</a><a href="/spolky">Spolky</a><a href="/obec">Obec</a><a href="/sluzby">Služby</a><a href="/turista">Pro turisty</a></nav></body></html>'
      const pick = vi.fn(async (links: { text: string; url: string }[], context: { meter?: (u: never) => Promise<void> }) => {
        await context.meter?.({
          purpose: 'discovery',
          model: 'claude-haiku-5-5',
          requestId: null,
          status: 'success',
          inputTokens: 800,
          outputTokens: 40,
          cachedInputTokens: 0,
        } as never)
        expect(links.map((l) => l.text)).toContain('Spolky')
        return ['https://jina-obec.test/spolky', 'https://jinde.test/x']
      })
      const year = { from: new Date(Date.now() - 86_400_000), to: new Date(Date.now() + 86_400_000) }
      const before = await countScrapingRuns(payload, obec.id, year.from, year.to)
      const found = await discoverSourcesFor(
        payload,
        'https://jina-obec.test/',
        { municipalityId: obec.id, organizationId: null, userId: admin.id },
        {
          fetchUrl: async (url) => {
            if (url === 'https://jina-obec.test/') return page(url, home)
            if (url === 'https://jina-obec.test/spolky') return page(url, '<main><p>Spolky obce</p></main>')
            throw new ImportFetchError('404', 'http_error', 404)
          },
          pickEventsPage: pick as never,
        },
      )
      expect(pick).toHaveBeenCalledTimes(1)
      // Only what the menu offered comes back.
      expect(found).toEqual([
        expect.objectContaining({ url: 'https://jina-obec.test/spolky', free: false, label: METERED_LABEL }),
      ])
      const calls = await payload.find({
        collection: 'usage-events',
        where: { and: [{ municipality: { equals: obec.id } }, { operationType: { equals: 'event_import_discovery' } }] },
        overrideAccess: true,
      })
      expect(calls.totalDocs).toBe(1)
      expect(await countScrapingRuns(payload, obec.id, year.from, year.to)).toBe(before)
    })

    it('a discovery call is never counted as a read, even on a run', async () => {
      const year = { from: new Date(Date.now() - 86_400_000), to: new Date(Date.now() + 86_400_000) }
      const before = await countScrapingRuns(payload, obec.id, year.from, year.to)
      const run = await payload.create({
        collection: 'import-runs',
        data: { municipality: obec.id, trigger: 'manual', status: 'success', startedAt: new Date().toISOString() },
        overrideAccess: true,
      })
      const usage = { kind: 'tokens' as const, inputTokens: 100, outputTokens: 10, cachedInputTokens: 0 }
      await recordUsageEvent(payload, {
        municipalityId: obec.id,
        importRunId: run.id,
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        operationType: 'event_import_discovery',
        source: 'api',
        usage,
      })
      expect(await countScrapingRuns(payload, obec.id, year.from, year.to)).toBe(before)
      await recordUsageEvent(payload, {
        municipalityId: obec.id,
        importRunId: run.id,
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        operationType: 'event_import',
        source: 'worker',
        usage,
      })
      expect(await countScrapingRuns(payload, obec.id, year.from, year.to)).toBe(before + 1)
    })
  })
})
