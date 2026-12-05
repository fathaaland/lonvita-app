import type {
  Access,
  CollectionAfterChangeHook,
  CollectionBeforeChangeHook,
  CollectionBeforeOperationHook,
  CollectionBeforeValidateHook,
  CollectionConfig,
} from 'payload'
import { APIError } from 'payload'

import { scrapingLimitsOf, sourceRefusal } from '@/lib/billing/scraping'
import { lockRowOrRefuse } from '@/lib/db-lock'

import { canAccessImportRecords, importOwnerFor } from './access/import'
import { getAdministeredMunicipalityIds } from './access/shared'
import { auditDeletion, writeAuditLog } from './shared/auditLog'
import { IMPORT_LIMITS } from '@/lib/import/contracts'
import { ImportFetchError, normalizeSourceUrl } from '@/lib/import/fetch'
import { enqueueImportEvents } from '@/lib/queue/queues'
import { logger, serializeError } from '@/lib/logger'
import { relationId } from '@/lib/relations'
import { guardReadOnlyObec } from './shared/readOnlyObec'

const SOURCE_URL_MAX_LENGTH = 2000

/** An obec's admin adds sources for the obec, an approved organizer for their organization
 * (access/import importOwnerFor) — trusted internal writes (seeds, tests) for anyone. */
const canCreateSource: Access = async ({ req, data }) => {
  if (!req.user) return false
  return Boolean(await importOwnerFor(req.payload, req.user, String(relationId(data?.municipality) ?? ''), req))
}

/** The client names the obec, the address, a label, and confirms the web is theirs or they may take
 * events from it — the rest is the system's, the owner included: the obec for its admin, their
 * organization for an organizer (importOwnerFor). The address must be a public web address (fetch
 * normalizeSourceUrl), once per owner, and an obec keeps at most IMPORT_LIMITS.sourcesPerMunicipality
 * of them, its organizers' counted in. */
const prepareSource: CollectionBeforeValidateHook = async ({ data, req, operation }) => {
  if (operation !== 'create' || !data) return data
  const raw = typeof data.url === 'string' ? data.url : ''
  if (!raw.trim() || raw.length > SOURCE_URL_MAX_LENGTH)
    throw new APIError('Zadejte adresu stránky s akcemi.', 400)
  let url: string
  try {
    url = normalizeSourceUrl(raw).toString()
  } catch (error) {
    throw new APIError(error instanceof ImportFetchError ? error.message : 'Neplatná adresa.', 400)
  }
  // Trusted internal writes (no user — seeds, tests) aren't anyone's word.
  if (req.user && data.ownerConsent !== true) {
    throw new APIError(
      'Potvrďte, že web provozujete, nebo že vám jeho provozovatel převzetí akcí dovolil.',
      400,
    )
  }

  const municipalityId = relationId(data.municipality)
  if (!municipalityId) throw new APIError('Chybí obec.', 400)
  // Whose it is is never the client's word — the system's own writes may name an organization.
  const owner = req.user
    ? await importOwnerFor(req.payload, req.user, municipalityId, req)
    : { organization: relationId(data.organization) ? Number(relationId(data.organization)) : null }
  if (!owner) throw new APIError('Zdroje akcí tu přidává admin obce nebo její schválený organizátor.', 403)

  const existing = await req.payload.find({
    collection: 'event-sources',
    where: { municipality: { equals: municipalityId } },
    select: { url: true, organization: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  const own = existing.docs.filter((s) => (relationId(s.organization) ?? null) === (owner.organization ? String(owner.organization) : null))
  if (own.some((s) => s.url === url)) throw new APIError('Tenhle zdroj už máte.', 400)
  const limit = IMPORT_LIMITS.sourcesPerMunicipality
  if (existing.docs.length >= limit) {
    throw new APIError(`Obec může mít nejvýš ${limit} zdrojů akcí.`, 400)
  }
  if (owner.organization && own.length >= IMPORT_LIMITS.sourcesPerOrganization) {
    throw new APIError(`Organizace může mít nejvýš ${IMPORT_LIMITS.sourcesPerOrganization} zdrojů akcí.`, 400)
  }
  // The obec's scraping package (lib/billing/scraping) — trusted internal writes (seeds, tests) aside.
  if (req.user && data.enabled !== false) {
    // Two admins (or two tabs) adding at once would each count the other's source as not there yet.
    await lockRowOrRefuse(req, 'municipalities', Number(municipalityId))
    // The obec's package covers its organizers' sources too — one count for all of them.
    const enabledNow = await req.payload.count({
      collection: 'event-sources',
      where: {
        and: [{ municipality: { equals: municipalityId } }, { enabled: { equals: true } }],
      },
      overrideAccess: true,
      req,
    })
    const refusal = sourceRefusal(
      await scrapingLimitsOf(req.payload, Number(municipalityId), { req }),
      enabledNow.totalDocs,
    )
    if (refusal) throw new APIError(refusal, 400)
  }

  const label = typeof data.label === 'string' ? data.label.trim().slice(0, 120) : ''
  return {
    municipality: Number(municipalityId),
    organization: owner.organization,
    url,
    label: label || new URL(url).hostname.replace(/^www\./, ''),
    enabled: data.enabled !== false,
    createdBy: req.user?.id ?? null,
    ownerConsentAt: req.user ? new Date().toISOString() : null,
    // Read straight away (readNewSource) — the panel shows it waiting.
    queuedAt: data.enabled !== false ? new Date().toISOString() : null,
  }
}

/** The failures a robots.txt waiver is the answer to (lib/import/fetch). */
const ROBOTS_ERROR_CODES = new Set(['robots_disallowed', 'robots_unavailable'])

/** Who let the import past the web's robots.txt, and when — set with the switch, cleared with it.
 * A source switched back on, or just let past robots.txt, is read right away (readNewSource) — the
 * panel shows it waiting. */
const recordSourceChange: CollectionBeforeChangeHook = async ({ data, originalDoc, operation, req }) => {
  if (operation !== 'update' || !data) return data
  const now = new Date().toISOString()
  const waived = Boolean(data.ignoreRobots ?? originalDoc?.ignoreRobots)
  const waiverChanged = waived !== Boolean(originalDoc?.ignoreRobots)
  // Only for a web whose robots.txt actually kept the import out (what the panel offers it for) —
  // not a way to read any page past its robots.txt, nor to have it read through again and again by
  // switching it off and on. The platform's admins may set it regardless.
  if (
    waiverChanged &&
    waived &&
    req.user &&
    req.user.role !== 'admin' &&
    !ROBOTS_ERROR_CODES.has(originalDoc?.lastErrorCode ?? '')
  ) {
    throw new APIError(
      'Výjimku z robots.txt jde zapnout jen u zdroje, který robots.txt zablokoval.',
      400,
    )
  }
  // Only the obec vouches for running a web (its own) — an organizer's say-so isn't enough to read
  // past a site's robots.txt.
  if (waiverChanged && waived && req.user && req.user.role !== 'admin') {
    const administered = await getAdministeredMunicipalityIds(req.payload, req.user.id, req)
    if (!administered.includes(String(relationId(originalDoc?.municipality)))) {
      throw new APIError('Výjimku z robots.txt může zapnout jen správce obce pro web obce.', 403)
    }
  }
  const enabled = Boolean(data.enabled ?? originalDoc?.enabled)
  const switchedOn = enabled && !originalDoc?.enabled
  // Switching one back on counts against the package like adding one (the system's own writes aside).
  if (switchedOn && req.user) {
    const municipalityId = Number(relationId(originalDoc?.municipality))
    await lockRowOrRefuse(req, 'municipalities', municipalityId)
    const others = await req.payload.count({
      collection: 'event-sources',
      where: {
        and: [
          { municipality: { equals: municipalityId } },
          { enabled: { equals: true } },
          { id: { not_equals: originalDoc?.id } },
        ],
      },
      overrideAccess: true,
      req,
    })
    const refusal = sourceRefusal(await scrapingLimitsOf(req.payload, municipalityId, { req }), others.totalDocs)
    if (refusal) throw new APIError(refusal, 400)
  }
  return {
    ...data,
    ...(waiverChanged
      ? { ignoreRobotsAt: waived ? now : null, ignoreRobotsBy: waived ? (req.user?.id ?? null) : null }
      : {}),
    ...((switchedOn || (waiverChanged && waived)) && enabled ? { queuedAt: now } : {}),
  }
}

/** One source at a time through the API — a bulk update by `where` would check each against the
 * package on its own, none seeing the others switched on in the same request. The panel only ever
 * changes one; a platform admin and the system's own writes may still change many. */
const refuseBulkUpdate: CollectionBeforeOperationHook = async ({ args, operation, req }) => {
  if (operation !== 'update') return args
  const { id, overrideAccess } = args as { id?: number | string; overrideAccess?: boolean }
  // Over REST `overrideAccess` is undefined (Payload reads that as "enforce access"), only the Local
  // API's own calls say `true` — so it's `true` that lets a write past, not "anything but false".
  if (overrideAccess === true || !req.user || id !== undefined || req.user.role === 'admin') return args
  throw new APIError('Zdroje akcí se mění jen po jednom.', 403)
}

/** A new source is read straight away — the owner sees what it brings without waiting for the next
 * night; so is one switched back on, and one just let past its web's robots.txt. Never blocks
 * saving it. */
const readNewSource: CollectionAfterChangeHook = async ({ doc, operation, previousDoc, req }) => {
  const switchedOn = operation === 'update' && doc.enabled && !previousDoc?.enabled
  const waived = operation === 'update' && doc.ignoreRobots && !previousDoc?.ignoreRobots
  if (operation === 'update' && Boolean(doc.ignoreRobots) !== Boolean(previousDoc?.ignoreRobots)) {
    // The owner's word that they run the web (the obec, or the organizer's organization) — kept with who gave it.
    writeAuditLog(req.payload, {
      source: req,
      action: 'event-sources.robots-waiver',
      actor: req.user?.id ?? null,
      targetCollection: 'event-sources',
      targetId: doc.id,
      municipality: Number(relationId(doc.municipality)),
      metadata: { url: doc.url, ignoreRobots: Boolean(doc.ignoreRobots) },
    })
  }
  if (operation === 'create') {
    writeAuditLog(req.payload, {
      source: req,
      action: 'event-sources.create',
      actor: req.user?.id ?? null,
      targetCollection: 'event-sources',
      targetId: doc.id,
      municipality: Number(relationId(doc.municipality)),
      // The owner's word that they may take events from the web — kept with who gave it.
      metadata: { url: doc.url, ownerConsent: Boolean(doc.ownerConsentAt) },
    })
  }
  if ((operation === 'create' && doc.enabled) || switchedOn || (waived && doc.enabled)) {
    // Let past robots.txt: read through now, whatever was (or wasn't) read before.
    const trigger = operation === 'create' ? 'new_source' : waived ? 'manual' : 'daily'
    // A moment's delay: this still runs inside the request's transaction.
    await enqueueImportEvents(
      {
        kind: 'source',
        sourceId: doc.id,
        trigger,
        requestedBy: req.user?.id ?? null,
      },
      // A source switched off and on again over and over is one read, not one per click — each kind
      // of read on its own, so a waiver given right after adding the source still gets its read.
      { delay: 3_000, deduplication: { id: `import-source-read-${doc.id}-${trigger}`, ttl: 60_000 } },
    ).catch((error) =>
      logger.warn('New import source not queued', {
        event: 'import.source_enqueue_failed',
        sourceId: doc.id,
        ...serializeError(error),
      }),
    )
  }
  return doc
}

const systemField = { create: () => false, update: () => false }
const hiddenSystemField = {
  read: ({ req }: { req: { user?: { role?: string } | null } }) => req.user?.role === 'admin',
  create: () => false,
  update: () => false,
}

/**
 * A page events are read from — the obec's own web calendar, the cultural centre's program, a public
 * Google Calendar — kept by an obec, looked after by its admins, or by one of its organizers for
 * their organization (access/import); either way within the obec's scraping package. The
 * worker checks every enabled one each night and reads it through once a week (and right after it's
 * added); what it finds waits for the owner in EventImportCandidates, and events already taken over
 * from it are kept in step with it (lib/import/sync).
 */
export const EventSources: CollectionConfig = {
  slug: 'event-sources',
  labels: {
    singular: 'Event Source',
    plural: 'Event Sources',
  },
  admin: {
    useAsTitle: 'label',
    defaultColumns: ['label', 'municipality', 'organization', 'enabled', 'lastRunAt', 'lastError'],
    description:
      "Web pages and calendars an obec's (or its organizers') events are imported from (docs/import-akci-z-webu.md).",
  },
  access: {
    read: canAccessImportRecords,
    create: canCreateSource,
    update: canAccessImportRecords,
    delete: canAccessImportRecords,
  },
  fields: [
    {
      name: 'municipality',
      type: 'relationship',
      relationTo: 'municipalities',
      required: true,
      index: true,
      access: { update: () => false },
    },
    {
      name: 'organization',
      type: 'relationship',
      relationTo: 'organizations',
      index: true,
      // An organizer's source — events go in as their organization's. Empty: the obec's own. Set
      // by the system (prepareSource), never by the client.
      access: systemField,
      admin: { position: 'sidebar', readOnly: true },
    },
    // Fixed once added — a different address is a different source.
    {
      name: 'url',
      type: 'text',
      required: true,
      maxLength: SOURCE_URL_MAX_LENGTH,
      access: { update: () => false },
    },
    { name: 'label', type: 'text', maxLength: 120 },
    { name: 'enabled', type: 'checkbox', defaultValue: true },
    {
      name: 'createdBy',
      type: 'relationship',
      relationTo: 'users',
      access: systemField,
      admin: { position: 'sidebar' },
    },
    {
      // When whoever added it confirmed the web is theirs, or that its operator lets them take
      // events from it (the request's `ownerConsent: true`).
      name: 'ownerConsentAt',
      type: 'date',
      access: systemField,
      admin: { position: 'sidebar' },
    },
    {
      // The source's owner (the obec, or the organizer's organization) runs this web and lets the
      // import read it although its robots.txt keeps robots out — typically a web vendor's default nobody changed. Its own site only
      // (lib/import/pipeline waiveRobotsFor); offered once a read fails on robots.txt.
      name: 'ignoreRobots',
      type: 'checkbox',
      defaultValue: false,
      access: { create: () => false },
    },
    {
      name: 'ignoreRobotsAt',
      type: 'date',
      access: systemField,
      admin: { position: 'sidebar' },
    },
    {
      name: 'ignoreRobotsBy',
      type: 'relationship',
      relationTo: 'users',
      access: systemField,
      admin: { position: 'sidebar' },
    },
    {
      // What the last successful read found the address to be.
      name: 'format',
      type: 'select',
      access: systemField,
      options: [
        { label: 'iCal', value: 'ical' },
        { label: 'schema.org', value: 'jsonld' },
        { label: 'HTML (AI)', value: 'html' },
        { label: 'RSS/Atom (AI)', value: 'feed' },
        { label: 'PDF (AI)', value: 'pdf' },
        { label: 'Image (AI)', value: 'image' },
      ],
      admin: { position: 'sidebar' },
    },
    { name: 'lastRunAt', type: 'date', access: systemField, admin: { position: 'sidebar' } },
    {
      // A read asked for (a new source, "Projít teď", switched back on) and not started yet.
      name: 'queuedAt',
      type: 'date',
      access: systemField,
      admin: { position: 'sidebar' },
    },
    {
      // The worker is reading it now — cleared when it's done (IMPORT_LIMITS.runStaleMinutes when
      // the worker died midway).
      name: 'runningSince',
      type: 'date',
      access: systemField,
      admin: { position: 'sidebar' },
    },
    { name: 'lastSuccessAt', type: 'date', access: systemField, admin: { position: 'sidebar' } },
    { name: 'lastError', type: 'text', access: systemField, admin: { position: 'sidebar' } },
    {
      // What kind of failure it was (ImportFetchError code…) — the panel offers what helps with it.
      name: 'lastErrorCode',
      type: 'text',
      access: systemField,
      admin: { position: 'sidebar' },
    },
    { name: 'lastFoundCount', type: 'number', access: systemField, admin: { position: 'sidebar' } },
    {
      name: 'consecutiveFailures',
      type: 'number',
      defaultValue: 0,
      access: systemField,
      admin: { position: 'sidebar' },
    },
    {
      // A fingerprint of the dated lines last read — a page changed elsewhere isn't sent to the AI again.
      name: 'lastContentHash',
      type: 'text',
      access: hiddenSystemField,
      admin: { hidden: true },
    },
    {
      // What the server said identifies the version last read (ETag, Last-Modified) — asked back,
      // an unchanged page isn't even downloaded (lib/import/pipeline readUrl).
      name: 'etag',
      type: 'text',
      access: hiddenSystemField,
      admin: { hidden: true },
    },
    { name: 'lastModified', type: 'text', access: hiddenSystemField, admin: { hidden: true } },
  ],
  hooks: {
    beforeOperation: [
      refuseBulkUpdate,
      guardReadOnlyObec({ collection: 'event-sources', operations: ['create', 'update'], municipalityOf: (r) => r.municipality }),
    ],
    beforeValidate: [prepareSource],
    beforeChange: [recordSourceChange],
    afterChange: [readNewSource],
    afterDelete: [
      auditDeletion<{ url?: string; municipality?: number | { id: number } | null }>((doc) => ({
        municipality: Number(relationId(doc.municipality)) || null,
        metadata: { url: doc.url },
      })),
    ],
  },
  timestamps: true,
}
