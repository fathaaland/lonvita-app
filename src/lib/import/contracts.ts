/**
 * Importing events from the calendars obce and organizations already keep on their websites
 * (docs/import-akci-z-webu.md). Whatever the input — a web page, an iCal feed, a pasted program, a
 * PDF of the zpravodaj — it ends up as ExtractedEvents, which become candidates the obec's admin
 * approves (collections EventImportCandidates). Shared by the worker, the API routes and the UI.
 */

/** A calendar day and, when the source says, a time — in Prague, as written on the source. */
export type WallTime = { date: string; time: string | null }

/** One event as the source describes it — nothing checked, geocoded or deduplicated yet. */
export type ExtractedEvent = {
  title: string
  description: string | null
  start: WallTime
  end: WallTime | null
  /** "Sokolovna", "Náměstí Republiky" — the place as written. */
  locationName: string | null
  /** Street address, when the source gives one. */
  address: string | null
  /** Coordinates the source itself carries (iCal GEO, schema.org geo). */
  lat?: number | null
  lng?: number | null
  /** The event's own page, absolute. */
  detailUrl: string | null
  /** Names from the platform's category list the extractor matched it to. */
  categoryNames: string[]
  isPaid: boolean | null
  priceCzk: number | null
  /** The source marks it as called off ("ZRUŠENO"). */
  cancelled: boolean
  /** The source's own stable id (iCal UID + occurrence). */
  externalId: string | null
  /** What the event form (Events) also asks for and a source may state: the event's picture (its
   * address — the worker saves it as media, lib/import/images), the accessibility of its place
   * (IMPORT_ACCESSIBILITY_TAGS), its capacity. Taken from structured data and the event's own page. */
  imageUrl?: string | null
  accessibilityTags?: string[] | null
  capacity?: number | null
  /** Already read before (a candidate of the obec's): the AI only confirmed it's still listed, and
   * its date, time, place or cancellation as they stand — its page and poster aren't read again. */
  alreadyRead?: boolean
}

/** The accessibility of a place, as the event form has it (Events.accessibilityTags). */
export const IMPORT_ACCESSIBILITY_TAGS = ['wheelchair_access', 'induction_loop', 'seating', 'accessible_wc'] as const

export type ImportAccessibilityTag = (typeof IMPORT_ACCESSIBILITY_TAGS)[number]

/** Only the known tags, each once. */
export const accessibilityTagsOf = (value: unknown): ImportAccessibilityTag[] =>
  Array.isArray(value)
    ? [
        ...new Set(
          value.filter((t): t is ImportAccessibilityTag => IMPORT_ACCESSIBILITY_TAGS.includes(t as ImportAccessibilityTag)),
        ),
      ]
    : []

/** A capacity a source states — a whole number of places, within reason; null otherwise. */
export const capacityOf = (value: unknown): number | null => {
  const n = typeof value === 'string' ? Number(value.replace(/\s/g, '')) : Number(value)
  return Number.isInteger(n) && n >= 1 && n <= 100_000 ? n : null
}

/** Why a candidate isn't ready to approve as it is — or something the admin should look at. */
export const IMPORT_WARNINGS = {
  location_missing: 'Místo konání chybí — doplňte ho na mapě.',
  location_not_found: 'Místo se nepodařilo najít na mapě — doplňte ho.',
  outside_radius: 'Nalezené místo leží mimo okruh obce — zkontrolujte ho.',
  time_missing: 'Zdroj neuvádí čas začátku — doplňte ho.',
  no_category: 'Nepodařilo se určit kategorii — vyberte ji.',
  possible_duplicate: 'V Lonvitě už je podobná akce ve stejný den.',
  cancelled_at_source: 'Zdroj akci uvádí jako zrušenou.',
  missing_at_source: 'Akce ze zdroje zmizela — zkontrolujte, jestli se koná.',
} as const

export type ImportWarning = keyof typeof IMPORT_WARNINGS

/** Every warning holds a candidate back from approval without opening it — each one is something
 * the admin has to fill in or look at first. */
export const isReadyToApprove = (warnings: readonly string[] | null | undefined): boolean => (warnings ?? []).length === 0

/**
 * What a pass over its source found about an event already taken over (EventImportCandidates
 * `syncNotices`) — what the import didn't change on its own and the owner should look at. Changes
 * nobody made in Lonvita are applied; an event is never cancelled by the import.
 */
export const SYNC_NOTICES = {
  changed: 'Na webu se akce změnila, ale v Lonvitě jste ji mezitím upravili — rozhodněte, co platí.',
  not_applied: 'Na webu se akce změnila a změnu se nepodařilo převzít — zkontrolujte ji.',
  cancelled_at_source: 'Web akci uvádí jako zrušenou. Zrušit ji v Lonvitě musíte sami.',
  missing_at_source: 'Akce z webu zmizela — zkontrolujte, jestli se koná.',
} as const

export type SyncNoticeCode = keyof typeof SYNC_NOTICES

/** The parts of a taken-over event kept in step with its source. Not the description — the AI
 * words it anew on every read, which isn't a change worth telling the participants about. */
export type SyncField = 'title' | 'start' | 'end' | 'place'

export const SYNC_FIELD_LABELS: Record<SyncField, string> = {
  title: 'název',
  start: 'začátek',
  end: 'konec',
  place: 'místo',
}

export type SyncNotice = { code: SyncNoticeCode; fields?: SyncField[] }

/** Where a candidate came from. */
export type ImportOrigin = 'source' | 'text' | 'file'

/**
 * Why a source is read: the nightly check (AI only when the page changed), the weekly full pass, the
 * owner's "Zkontrolovat teď", or its first read after being added. The full ones read the page and
 * the detail pages of its taken-over events whether they changed or not.
 */
export type SourceTrigger = 'daily' | 'weekly' | 'manual' | 'new_source'

export const isFullPass = (trigger: SourceTrigger): boolean => trigger === 'weekly' || trigger === 'manual'

/** What the worker is asked to read: a saved source, a pasted program or an uploaded file. */
export type ImportInput =
  | {
      kind: 'source'
      sourceId: number | string
      /** Absent on jobs queued before triggers existed — read as the nightly check. */
      trigger?: SourceTrigger
      requestedBy?: number | string | null
    }
  | {
      kind: 'text'
      municipalityId: number | string
      requestedBy: number | string
      /** An organizer's import — for their organization (access/import). Empty: the obec's. */
      organizationId?: number | null
      text: string
    }
  | {
      kind: 'file'
      municipalityId: number | string
      requestedBy: number | string
      organizationId?: number | null
      fileKey: string
      fileName: string
      mimeType: string
    }

export const IMPORT_LIMITS = {
  /** Sources one obec may keep at all, switched on or off — a technical ceiling only. How many it
   * may have switched on is its scraping package's (lib/billing/scraping). */
  sourcesPerMunicipality: 100,
  /** Sources (switched on or off) one organizer's organization may keep — so one of them can't fill
   * the obec's whole ceiling and leave nothing for the obec and the others. */
  sourcesPerOrganization: 10,
  /** A pasted program. */
  textMaxChars: 50_000,
  /** An uploaded file — under Vercel's 4.5 MB request body limit. */
  fileMaxBytes: 4 * 1024 * 1024,
  /** What a fetched page may weigh. */
  fetchMaxBytes: 5 * 1024 * 1024,
  /** The text of a page handed to the AI. */
  aiTextMaxChars: 150_000,
  /** New candidates one run may add. */
  candidatesPerRun: 200,
  /** Detail pages one run may open to complete what the list page doesn't say — the address and
   * what the event is, most often (a list of names and dates links to them). Shared by new events
   * and the ones still waiting with a gap, soonest first. */
  detailPagesPerRun: 30,
  /** Main images (the poster, most often) of detail pages one run may have read — each one a call to
   * the stronger model, so it's the run's priciest part. */
  postersPerRun: 30,
  /** The longest edge a poster is sent at — what the model reads at full detail anyway; anything
   * bigger only costs more tokens. */
  posterMaxEdgePx: 1568,
  /** What one source's AI may cost a month (USD, about 50 Kč) before its posters stop being read —
   * the text of its pages still is. */
  posterMonthlyUsdPerSource: 2,
  /** Pages of a paginated list ("Další", "2", "3"…) read in one run, the first one included. */
  listPagesPerRun: 5,
  /** "Načíst další" clicks on one list page. */
  loadMoreClicks: 10,
  /** Scrolls to the bottom of one list page, for lists that grow as they're scrolled. */
  scrollSteps: 12,
  /** Requests the browser may make while rendering one page — scripts, data, styles. */
  browserRequestsPerPage: 150,
  /** How long rendering one page may take in all, scrolling and clicking included. */
  browserPageTimeoutMs: 45_000,
  /** Detail pages of taken-over events a full pass may open to check them. */
  syncDetailPagesPerRun: 20,
  /** Passes in a row an event has to be missing from its source before anybody is told. */
  missingPassesBeforeNotice: 2,
  /** Failed reads of a source in a row before its obec's admins are told. */
  failuresBeforeNotice: 3,
  /** Failed reads in a row before the source is switched off — no point knocking on a dead page
   * every night. The admins are told, and switch it back on when it's fixed. */
  failuresBeforePause: 7,
  /** A read still "running" after this long died with its worker — it's shown as finished. */
  runStaleMinutes: 15,
  /** "Zkontrolovat teď" on one source per day — each one may cost an AI read. */
  manualRunsPerSourcePerDay: 5,
  /** How far ahead a recurring schedule is spelled out into single dates. */
  recurrenceDaysAhead: 60,
  /** How far ahead a pasted program or an uploaded file is taken — the admin brought all of it. */
  horizonDays: 365,
  /** How far ahead a source's events are taken on each pass. A sliding window: the weekly full pass
   * adds the week that just came into it, so a calendar months ahead comes in a week at a time —
   * still about three to four weeks before each event — and the AI never writes out (pays output
   * tokens for) what lies beyond it. */
  sourceWindowDays: 28,
} as const

export const IMPORT_FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const

export type ImportFileType = (typeof IMPORT_FILE_TYPES)[number]

export const isImportFileType = (value: unknown): value is ImportFileType => IMPORT_FILE_TYPES.includes(value as ImportFileType)

/** The User-Agent the worker fetches with — names us and where to find out who we are. */
// ASCII only — an HTTP header can't carry anything else (fetch refuses the request outright).
export const IMPORT_USER_AGENT = 'LonvitaBot/1.0 (+https://lonvita.cz; event calendar import)'

/** The robots.txt token we answer to, besides "*". */
export const IMPORT_ROBOTS_TOKEN = 'lonvitabot'

/** What a site's robots.txt needs so the import may read it — for its webmaster (ImportPanel). */
export const ROBOTS_ALLOW_LINES = 'User-agent: LonvitaBot\nAllow: /'
