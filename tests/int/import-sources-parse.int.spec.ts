import { describe, expect, it } from 'vitest'

import { eventsFromApiData, wallTimeOf } from '@/lib/import/api-events'
import { reachesPast } from '@/lib/import/browser'
import { findCalendarFeeds } from '@/lib/import/html'

/** The pure readers of a source: a page's own API data, the 28-day window, an obec's .ics links. */
describe('import source readers', () => {
  it('reads dates the way APIs give them, as Prague wall time', () => {
    expect(wallTimeOf('2027-03-12T18:00:00')).toEqual({ date: '2027-03-12', time: '18:00' })
    expect(wallTimeOf('2027-03-12T17:00:00Z')).toEqual({ date: '2027-03-12', time: '18:00' })
    expect(wallTimeOf('2027-03-12')).toEqual({ date: '2027-03-12', time: null })
    expect(wallTimeOf('2027-03-12T00:00:00')).toEqual({ date: '2027-03-12', time: null })
    expect(wallTimeOf('12. 3. 2027 9:30')).toEqual({ date: '2027-03-12', time: '09:30' })
    expect(wallTimeOf(Date.UTC(2027, 2, 12, 17, 0) / 1000)).toEqual({ date: '2027-03-12', time: '18:00' })
    expect(wallTimeOf({ dateTime: '2027-03-12T18:00:00' })).toEqual({ date: '2027-03-12', time: '18:00' })
    expect(wallTimeOf('zítra')).toBeNull()
    expect(wallTimeOf('2027-02-30')).toBeNull()
  })

  it("takes a page's event list out of its JSON, in the window, and ignores what isn't a calendar", () => {
    const api = {
      url: 'https://www.obec.cz/api/akce',
      json: JSON.stringify({
        data: [
          { id: 1, title: { rendered: 'Jarmark' }, start_date: '2027-01-05 10:00', venue: 'Náves', url: '/akce/jarmark' },
          { id: 2, nazev: 'Koncert', datum_od: '6. 1. 2027 19:00', misto: 'Kostel' },
          { id: 3, name: 'Ples', start: '2027-01-09T20:00:00', status: 'zrušeno' },
          { id: 4, name: 'Loňská akce', start: '2026-01-01' },
          { id: 5, name: 'Daleko', start: '2027-06-01' },
        ],
      }),
    }
    const menu = {
      url: 'https://www.obec.cz/api/menu',
      json: JSON.stringify([{ label: 'Úvod' }, { label: 'Kontakt' }, { label: 'Úřad' }]),
    }
    const events = eventsFromApiData([api, menu], { from: '2026-12-04', until: '2027-01-31' })
    expect(events.map((e) => e.title)).toEqual(['Jarmark', 'Koncert', 'Ples'])
    expect(events[0]).toMatchObject({
      start: { date: '2027-01-05', time: '10:00' },
      locationName: 'Náves',
      detailUrl: 'https://www.obec.cz/akce/jarmark',
      externalId: '1',
    })
    expect(events[2].cancelled).toBe(true)

    // Fewer than three: likely not the calendar — the page is read as usual.
    const two = { url: api.url, json: JSON.stringify([{ title: 'A', start: '2027-01-05' }, { title: 'B', start: '2027-01-06' }]) }
    expect(eventsFromApiData([two], { from: '2026-12-04' })).toEqual([])
    expect(eventsFromApiData([{ url: api.url, json: 'not json' }], { from: '2026-12-04' })).toEqual([])
  })

  it('knows when a loaded list already reaches past the window', () => {
    const today = new Date('2026-12-04T12:00:00Z')
    // Day and month only: January is next year's.
    expect(reachesPast('5. 1. Ples · 10. 1. Koncert · 15. 1. Jarmark', '2027-01-01', today)).toBe(true)
    expect(reachesPast('5. 12. Mikuláš · 6. 12. Jarmark · 2027-01-10', '2027-01-01', today)).toBe(false)
    expect(reachesPast('2027-02-01 2027-02-02 2027-02-03', '2027-01-01', today)).toBe(true)
  })

  it("finds the obec's calendar feed among its links, not one event's .ics", () => {
    const html = `<html><body>
      <a href="webcal://www.obec.cz/kalendar.ics">Odebírat kalendář</a>
      <a href="/akce/?ical=1">Export iCal</a>
      <a href="/akce/123/ics/event-123.ics">Přidat do kalendáře</a>
      <a href="/dokument.pdf">Dokument</a>
    </body></html>`
    expect(findCalendarFeeds(html, 'https://www.obec.cz/akce')).toEqual([
      'https://www.obec.cz/kalendar.ics',
      'https://www.obec.cz/akce/?ical=1',
    ])
  })
})
