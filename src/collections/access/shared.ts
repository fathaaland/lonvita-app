import { sql } from '@payloadcms/db-postgres'
import type { Access, FieldAccess, PayloadRequest, Where } from 'payload'
import { relationKey } from '@/lib/relations'
import { allForReq } from '@/lib/db-parallel'

export const isLoggedIn: Access = ({ req }) => Boolean(req.user)

const ROLE_CACHE_PREFIX = 'userRoles:municipalities:'

const municipalityIdsOfRole = (
  payload: import('payload').Payload,
  userId: number,
  role: 'municipality_admin' | 'organizer',
  req?: PayloadRequest,
): Promise<string[]> => {
  const load = async () => {
    const result = await payload.find({
      collection: 'user-roles',
      where: { and: [{ user: { equals: userId } }, { role: { equals: role } }] },
      depth: 0,
      limit: 200,
      pagination: false,
      overrideAccess: true,
      req,
    })
    return result.docs.map((doc) => String(typeof doc.municipality === 'object' ? doc.municipality.id : doc.municipality))
  }
  if (!req) return load()
  const cached = perRequest(req, `${ROLE_CACHE_PREFIX}${role}:${userId}`, load)
  // A failed lookup isn't kept for the rest of the request.
  cached.catch(() => {
    delete (req.context as Record<string, unknown>)[`${ROLE_CACHE_PREFIX}${role}:${userId}`]
  })
  return cached
}

/** Drops what the request remembers about who holds which role — a role was just granted, changed or revoked in it. */
const forgetRolesOf = (req?: PayloadRequest) => {
  const context = req?.context as Record<string, unknown> | undefined
  if (!context) return
  for (const key of Object.keys(context)) if (key.startsWith(ROLE_CACHE_PREFIX)) delete context[key]
}

/** IDs of municipalities where this user holds a "municipality_admin" UserRole (municipality-level, not platform Users.role). */
export const getAdministeredMunicipalityIds = (
  payload: import('payload').Payload,
  userId: number,
  /** The caller's request — inside a transaction the lookup must run on its connection: a second one
   * per request is what runs the pool dry under a rush (and a timeout there rolls the caller back).
   * It also holds the answer for the rest of the request: every collection's access and every
   * relationship Payload populates asks again, which showed up in production as one identical
   * "user_roles" query repeated up to eleven times per request. */
  req?: PayloadRequest,
): Promise<string[]> => municipalityIdsOfRole(payload, userId, 'municipality_admin', req)

/**
 * Allows platform admins (Users.role === 'admin') everywhere, plus municipality admins
 * (a "user-roles" row with role "municipality_admin") scoped to the municipalities they administer.
 * Used by collections where a municipality admin needs to manage rows without being a
 * platform-level admin.
 *
 * Only valid for `read`/`update`/`delete` — Payload only ever applies an Access function's
 * returned `Where` clause to *filter existing rows*, which a `create` has none of. Wiring this
 * to `access.create` would silently grant unrestricted create (see `canCreateForAdministeredMunicipality`).
 */
export const isPlatformOrMunicipalityAdmin =
  (municipalityField = 'municipality'): Access =>
  async ({ req }) => {
    const { user, payload } = req
    if (!user) return false
    if (user.role === 'admin') return true

    const municipalityIds = await getAdministeredMunicipalityIds(payload, user.id, req)
    if (municipalityIds.length === 0) return false

    return { [municipalityField]: { in: municipalityIds } }
  }

/**
 * The `create`-safe counterpart to `isPlatformOrMunicipalityAdmin` above: a `create` access
 * function has no existing row to filter, so it must resolve to an actual boolean, checked
 * against the municipality on the submitted `data` itself — otherwise a municipality admin of
 * *any* obec could create rows filed under an obec they don't administer (e.g. grant themselves
 * "municipality_admin" of a town they have no role in).
 */
export const canCreateForAdministeredMunicipality =
  (municipalityField = 'municipality'): Access =>
  async ({ req, data }) => {
    const { user, payload } = req
    if (!user) return false
    if (user.role === 'admin') return true

    const municipalityIds = await getAdministeredMunicipalityIds(payload, user.id, req)
    if (municipalityIds.length === 0) return false

    const submitted = (data as Record<string, unknown> | undefined)?.[municipalityField]
    const submittedId =
      submitted && typeof submitted === 'object' && 'id' in submitted
        ? String((submitted as { id: unknown }).id)
        : submitted != null
          ? String(submitted)
          : undefined

    return submittedId ? municipalityIds.includes(submittedId) : false
  }

/**
 * Allows platform admins (Users.role === 'admin') everywhere; otherwise restricts read
 * access to rows the user owns (via `ownerField`, e.g. "user" or "requestedBy") or that
 * belong to a municipality they administer (via `municipalityWhereField`, which may be a
 * nested path like "event.municipality").
 */
export const canReadOwnOrAdministered =
  (ownerField: string, municipalityWhereField = 'municipality'): Access =>
  async ({ req }) => {
    const { user, payload } = req
    if (!user) return false
    if (user.role === 'admin') return true

    const administeredIds = await getAdministeredMunicipalityIds(payload, user.id, req)
    const or: Where[] = [{ [ownerField]: { equals: user.id } }]
    if (administeredIds.length > 0) or.push({ [municipalityWhereField]: { in: administeredIds } })
    return { or }
  }

/** IDs of municipalities where this user holds an "organizer" UserRole. */
export const getOrganizerMunicipalityIds = (
  payload: import('payload').Payload,
  userId: number,
  /** The caller's request — see getAdministeredMunicipalityIds: same connection, same answer for the whole request. */
  req?: PayloadRequest,
): Promise<string[]> => municipalityIdsOfRole(payload, userId, 'organizer', req)

/**
 * Field-level read access for a profile's volunteer-pool fields: only the person themselves and a
 * platform admin. Organizers see the pool through GET /api/admin/volunteers, which shows each
 * volunteer's contact only on the channels they allowed — never these raw fields.
 *
 * Without a `doc` Payload is asking whether the field may be used in a `where` query; only a
 * platform admin may, so nobody can list the pool by filtering on `isVolunteer`.
 */
export const canReadVolunteerFields: FieldAccess = ({ req, doc }) => {
  const { user } = req
  if (!user) return false
  if (user.role === 'admin') return true
  if (!doc) return false
  const ownerId = typeof doc.user === 'object' && doc.user ? doc.user.id : doc.user
  return String(ownerId) === String(user.id)
}

const profileOwnerId = (doc: Record<string, unknown>): string | null => {
  const owner = doc.user as number | { id: number } | null | undefined
  return owner == null ? null : String(typeof owner === 'object' ? owner.id : owner)
}

/** Looked up once per request — a profile list asks for every document's fields, and Payload asks a
 * collection's read access again for every relationship it populates. */
export const perRequest = <T>(req: PayloadRequest, key: string, load: () => Promise<T>): Promise<T> => {
  const context = (req.context ??= {}) as Record<string, unknown>
  return (context[key] ??= load()) as Promise<T>
}

const administeredIdsOf = (req: PayloadRequest, userId: number) => getAdministeredMunicipalityIds(req.payload, userId, req)

/** Events `userId` runs or co-organizes, or that are in an obec they administer — their Spravovat pages. */
const eventsManagedBy = (req: PayloadRequest, userId: number) =>
  perRequest(req, `profileAccess:events:${userId}`, async () => {
    const administeredIds = await administeredIdsOf(req, userId)
    const managed: Where[] = [{ organizer: { equals: userId } }, { coOrganizers: { in: [userId] } }]
    if (administeredIds.length > 0) managed.push({ municipality: { in: administeredIds } })
    const events = await req.payload.find({
      collection: 'events',
      where: { or: managed },
      select: { organizer: true },
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })
    return events.docs.map((e) => e.id)
  })

/** Everyone registered (in any status) for an event `userId` manages — the people on their
 * Spravovat pages. The distinct user ids straight from SQL: an obec admin manages every event of
 * the obec, and building a document per registration (Payload's find) for thousands of rows only
 * to keep their user id was the slowest part of reading a profile. In the request's transaction
 * when it has one, so a registration it just wrote counts. */
const registrantsManagedBy = (req: PayloadRequest, userId: number) =>
  perRequest(req, `profileAccess:registrants:${userId}`, async () => {
    const eventIds = (await eventsManagedBy(req, userId)).map(Number).filter(Number.isInteger)
    if (eventIds.length === 0) return new Set<string>()
    const db = req.payload.db as unknown as {
      drizzle: RawDb
      sessions?: Record<string, { db?: RawDb }>
    }
    const session = req.transactionID ? db.sessions?.[String(await req.transactionID)]?.db : undefined
    const { rows } = await (session ?? db.drizzle).execute(sql`
      SELECT DISTINCT "user_id" FROM "registrations"
      WHERE "event_id" = ANY(${`{${eventIds.join(',')}}`}::int[]) AND "deleted_at" IS NULL AND "user_id" IS NOT NULL
    `)
    return new Set(rows.map((row) => String(row.user_id)))
  })

type RawDb = { execute: (query: unknown) => Promise<{ rows: { user_id: number | string }[] }> }

/**
 * Whose profile (name, photo, home obec) someone may read — not a directory of every user:
 * - their own, and a platform admin everyone's;
 * - whoever organizes or co-organizes an event, or holds the organizer role — the public face of
 *   events (the name on the event detail, on an invitation, on a co-organizing request);
 * - who signed up for, or was invited / offered to help on, an event they manage;
 * - for an obec's admin: its residents and whoever holds or asks for a role in it.
 * Phone, date of birth and the volunteer fields keep their own, narrower field access.
 */
export const canReadProfile: Access = async ({ req }) => {
  const { user } = req
  if (!user) return false
  if (user.role === 'admin') return true
  return perRequest(req, `profileAccess:read:${user.id}`, () => profileReadWhere(req, user.id))
}

/**
 * Organizers, co-organizers and holders of the organizer role — the same for every reader, so held
 * for a minute per server instance instead of two full scans for every profile query anyone makes.
 * A new organizer shows up within that minute.
 */
const PUBLIC_FACES_TTL_MS = 60_000
let publicFaces: { at: number; ids: Promise<Set<string>> } | undefined
const publicFacesOf = (payload: import('payload').Payload): Promise<Set<string>> => {
  if (publicFaces && Date.now() - publicFaces.at < PUBLIC_FACES_TTL_MS) return publicFaces.ids
  const ids = (async () => {
    const [organizers, organizerRoles] = await Promise.all([
      payload.find({
        collection: 'events',
        where: { deletedAt: { exists: false } },
        select: { organizer: true, coOrganizers: true },
        depth: 0,
        pagination: false,
        overrideAccess: true,
      }),
      payload.find({
        collection: 'user-roles',
        where: { role: { equals: 'organizer' } },
        select: { user: true },
        depth: 0,
        pagination: false,
        overrideAccess: true,
      }),
    ])
    const faces = new Set<string>()
    for (const e of organizers.docs) {
      faces.add(relationKey(e.organizer))
      for (const co of e.coOrganizers ?? []) faces.add(relationKey(co))
    }
    for (const r of organizerRoles.docs) faces.add(relationKey(r.user))
    return faces
  })()
  publicFaces = { at: Date.now(), ids }
  // A failed load isn't kept — the next query tries again.
  ids.catch(() => {
    if (publicFaces?.ids === ids) publicFaces = undefined
  })
  return ids
}

/** This instance forgets the cached set at once when an event or an organizer role changes (other
 * instances within the minute). */
export const forgetPublicFaces = <T extends { doc?: unknown; req?: PayloadRequest }>({ doc, req }: T) => {
  publicFaces = undefined
  forgetRolesOf(req)
  return doc
}

const profileReadWhere = async (req: PayloadRequest, userId: number): Promise<Where> => {
  const { payload } = req
  const [faces, registrants, eventIds, administeredIds] = await allForReq(req, [
    () => publicFacesOf(payload),
    () => registrantsManagedBy(req, userId),
    () => eventsManagedBy(req, userId),
    () => administeredIdsOf(req, userId),
  ])

  const visible = new Set<string>([...faces, ...registrants])

  if (eventIds.length > 0) {
    const invitations = await payload.find({
      collection: 'volunteer-invitations',
      where: { event: { in: eventIds } },
      select: { volunteer: true },
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })
    for (const i of invitations.docs) visible.add(relationKey(i.volunteer))
  }

  const or: Where[] = [{ user: { equals: userId } }]
  if (administeredIds.length > 0) {
    or.push({ municipality: { in: administeredIds } })
    const [roles, requests] = await Promise.all([
      payload.find({
        collection: 'user-roles',
        where: { municipality: { in: administeredIds } },
        select: { user: true },
        depth: 0,
        pagination: false,
        overrideAccess: true,
      }),
      payload.find({
        collection: 'organizer-requests',
        where: { municipality: { in: administeredIds } },
        select: { user: true },
        depth: 0,
        pagination: false,
        overrideAccess: true,
      }),
    ])
    for (const doc of [...roles.docs, ...requests.docs]) visible.add(relationKey(doc.user))
  }
  visible.delete('null')
  visible.delete('undefined')
  if (visible.size > 0) or.push({ user: { in: [...visible].map(Number) } })
  return { or }
}

/**
 * Field-level read access for what a profile's onboarding asks (gender, interests, home area): only
 * the person themselves and a platform admin — nothing else in the app reads them. Like
 * canReadVolunteerFields, nobody else may filter by them either.
 */
export const canReadOwnProfileField: FieldAccess = ({ req, doc }) => {
  const { user } = req
  if (!user) return false
  if (user.role === 'admin') return true
  return Boolean(doc) && profileOwnerId(doc!) === String(user.id)
}

/** Date of birth: also the admins of the person's home obec — its analytics count the residents
 * aged 50+ (Datavita). */
export const canReadDateOfBirth: FieldAccess = async ({ req, doc }) => {
  const { user } = req
  if (!user) return false
  if (user.role === 'admin') return true
  if (!doc) return false
  if (profileOwnerId(doc) === String(user.id)) return true
  const municipality = doc.municipality as number | { id: number } | null | undefined
  if (municipality == null) return false
  const municipalityId = String(typeof municipality === 'object' ? municipality.id : municipality)
  return (await administeredIdsOf(req, user.id)).includes(municipalityId)
}

/** Phone: also whoever runs an event the person signed up for — the event's pořadatel,
 * spolupořadatelé and the obec's admins — to reach them about it (the Spravovat page). */
export const canReadPhone: FieldAccess = async ({ req, doc }) => {
  const { user } = req
  if (!user) return false
  if (user.role === 'admin') return true
  if (!doc) return false
  const ownerId = profileOwnerId(doc)
  if (ownerId === null) return false
  if (ownerId === String(user.id)) return true
  return (await registrantsManagedBy(req, user.id)).has(ownerId)
}
