/**
 * Query functions shaped to match what the (originally Supabase-backed) page components
 * already expect — snake_case field names, same nesting — so pages mostly only need their
 * data-fetching `useEffect` rewritten, not their JSX.
 */
import { takenPlaces } from '@/lib/capacity'
import { TERMS_VERSION } from '@/lib/legal'
import { ORGANIZER_ROLE_KIND, VOLUNTEER_ACCESS_KIND, type OrganizerRequestKind } from '@/lib/organizer-request-kinds'
import { buildQuery, buildWhereParams, del, get, patch, post, uploadFile, PayloadApiError } from './client'

import type { PayloadListResponse } from './client'
import type { AnyOrganizationType, OrganizationType } from '@/lib/organizations'
import { MUNICIPALITY_ORGANIZATION_TYPE } from '@/lib/organizations'
import type { OrganizationFeedbackSummary } from '@/lib/organization-stats'
import type { MunicipalityServices } from '@/lib/services/municipality-services'
import type { PackageUsage, UsagePeriodChoice } from '@/lib/services/package-usage'
import type { OrderOffer, PackageOrderView } from '@/lib/billing/package-orders'
import {
  ACCOUNT_DELETION_CONFIRMATION,
  type AccountDeletionBlockingEvent,
  type AccountDeletionSoleAdminObec,
} from '@/lib/accountDeletion'
import type { ReliabilityRecord } from '@/lib/reliability'
import { relationId } from '@/lib/relations'
import { fullNamesByUserIds } from './profile-names'
import type { ReferenceData } from '@/lib/reference-data'

// --- Municipalities ---------------------------------------------------------------------

/** "display.webp 960w, original.jpg 2560w" — the browser picks the smallest that fills the slot.
 * A photo uploaded before the downscaled copy existed has the original alone. */
function imageSrcSet(media: {
  url?: string | null
  width?: number | null
  sizes?: { display?: { url?: string | null; width?: number | null } | null } | null
}): string | null {
  const candidates = [media.sizes?.display, media]
    .filter((c): c is { url: string; width: number } => Boolean(c?.url && c?.width))
    .map((c) => `${c.url} ${c.width}w`)
  return candidates.length > 0 ? [...new Set(candidates)].join(', ') : null
}

export type RulesForCreation = 'municipality_only' | 'approved_organizers'

export type MunicipalityRow = {
  id: string
  name: string
  description: string | null
  lat: number
  lng: number
  rules_for_creation: RulesForCreation
  /** The obec pays for SMS / the AI import (lib/services) — what it doesn't have, the app leaves out. */
  sms_enabled: boolean
  import_ai_enabled: boolean
}

type PayloadMunicipality = {
  id: number
  name: string
  description?: string | null
  lat: number
  lng: number
  rulesForCreation?: RulesForCreation
  smsEnabled?: boolean | null
  importAiEnabled?: boolean | null
}

export async function getMunicipality(id: string): Promise<MunicipalityRow | null> {
  try {
    const doc = await get<PayloadMunicipality>(`/municipalities/${id}`)
    return {
      id: String(doc.id),
      name: doc.name,
      description: doc.description ?? null,
      lat: doc.lat,
      lng: doc.lng,
      rules_for_creation: doc.rulesForCreation ?? 'approved_organizers',
      sms_enabled: doc.smsEnabled === true,
      import_ai_enabled: doc.importAiEnabled === true,
    }
  } catch {
    return null
  }
}

/** The obec's packages and how much of them it used — with the prices for a platform admin only. */
export async function getMunicipalityServices(municipalityId: string): Promise<MunicipalityServices> {
  return get(`/municipalities/${municipalityId}/services`)
}

/** Who of the obec used how much of its packages in a licence year (lib/services/package-usage). */
export async function getPackageUsage(municipalityId: string, period: UsagePeriodChoice = 'current'): Promise<PackageUsage> {
  return get(`/municipalities/${municipalityId}/package-usage${period === 'previous' ? '?period=previous' : ''}`)
}

/** What the obec may order on top of its packages, and its orders (lib/billing/package-orders). */
export async function getPackageOrders(municipalityId: string): Promise<{ offers: OrderOffer[]; orders: PackageOrderView[] }> {
  return get(`/municipalities/${municipalityId}/package-orders`)
}

export async function requestPackageOrder(
  municipalityId: string,
  order: Pick<OrderOffer, 'service' | 'kind' | 'toPackage'>,
): Promise<void> {
  await post(`/municipalities/${municipalityId}/package-orders`, order)
}

export async function cancelPackageOrder(municipalityId: string, orderId: number): Promise<void> {
  await post(`/municipalities/${municipalityId}/package-orders/${orderId}/cancel`)
}

/** The platform confirms (applies at once) or rejects an obec's order. */
export async function decidePackageOrder(orderId: number, decision: 'confirm' | 'reject', note?: string): Promise<void> {
  await post(`/superadmin/package-orders/${orderId}/decide`, { decision, note })
}

export async function setMunicipalityRulesForCreation(municipalityId: string, rules: RulesForCreation): Promise<void> {
  await patch(`/municipalities/${municipalityId}`, { rulesForCreation: rules })
}

// --- Reference data (obce, categories, mikroregiony) ---------------------------------------

/** How long one page keeps the reference lists before asking again — the CDN holds them longer. */
const REFERENCE_TTL_MS = 5 * 60 * 1000
type ReferenceMemo = { at: number; data: Promise<ReferenceData> } | null
/** Kept on globalThis: a bundle may load this module more than once on a page (the layout's chunk
 * and the page's), and one answer should serve them all. */
const memo = globalThis as typeof globalThis & { __lonvitaReference?: ReferenceMemo }

/**
 * The obce, categories and mikroregiony from /api/reference: one request a page load, answered by
 * the CDN, instead of a database query per list per visit. Up to a few minutes behind — the screens
 * that change these lists (superadmin, the obec's admin) pass `fresh` and read them directly.
 */
function getReferenceData(): Promise<ReferenceData> {
  const cached = memo.__lonvitaReference
  if (cached && Date.now() - cached.at < REFERENCE_TTL_MS) return cached.data
  const data = get<ReferenceData>('/reference')
  memo.__lonvitaReference = { at: Date.now(), data }
  // A failed request isn't remembered — the next caller tries again.
  data.catch(() => {
    if (memo.__lonvitaReference?.data === data) memo.__lonvitaReference = null
  })
  return data
}

export type FreshOption = { fresh?: boolean }

export async function listMunicipalities(options?: FreshOption): Promise<Pick<MunicipalityRow, 'id' | 'name' | 'lat' | 'lng'>[]> {
  if (!options?.fresh) {
    const { municipalities } = await getReferenceData()
    return municipalities.map((m) => ({ id: String(m.id), name: m.name, lat: m.lat, lng: m.lng }))
  }
  const query = buildQuery({ sort: 'name', limit: 200 })
  const result = await get<PayloadListResponse<PayloadMunicipality>>(`/municipalities?${query}`)
  return result.docs.map((m) => ({ id: String(m.id), name: m.name, lat: m.lat, lng: m.lng }))
}

// --- Event categories --------------------------------------------------------------------

export type CategoryRow = { id: string; name: string; icon: string; color: string }

type PayloadCategory = { id: number; name: string; icon?: string | null; color?: string | null }

export async function getEventCategories(options?: FreshOption): Promise<CategoryRow[]> {
  if (!options?.fresh) {
    const { categories } = await getReferenceData()
    return categories.map((c) => ({ id: String(c.id), name: c.name, icon: c.icon, color: c.color }))
  }
  const query = buildQuery({ sort: 'name', limit: 200 })
  const result = await get<PayloadListResponse<PayloadCategory>>(`/event-categories?${query}`)
  return result.docs.map((c) => ({
    id: String(c.id),
    name: c.name,
    icon: c.icon ?? '',
    color: c.color ?? '',
  }))
}

// --- Media (event cover image) -------------------------------------------------------------

/** Uploads the event cover image (brief §4 — crop to a fixed aspect ratio happens server-side
 * via Media.ts's `imageSizes`). Returns the media doc id to store on Events.image. */
export async function uploadEventImage(file: File, alt: string): Promise<{ id: string; url: string | null }> {
  const uploaded = await uploadFile<{ id: number; url?: string | null }>('media', file, { alt })
  return { id: String(uploaded.id), url: uploaded.url ?? null }
}

// --- Events ---------------------------------------------------------------------------

/** Who runs an event besides the obec — a café, a club, or one person ("Vycházky pro seniory"). */
/** `owner_id` is null for the obec's own organization (type "municipality"). */
export type OrganizationRef = {
  id: string
  name: string
  type: AnyOrganizationType
  owner_id: string | null
  /** The organization's own photo or logo — set on its "Organizace" page. */
  avatar_url?: string | null
  /** Its obec — for the obec's own organization, whose admins answer for it. */
  municipality_id?: string | null
}

export type EventRow = {
  id: string
  title: string
  description?: string
  date_time: string
  end_date_time: string | null
  location_text: string
  lat: number | null
  lng: number | null
  accessibility_tags: string[]
  capacity: number
  registration_approval_mode: 'auto' | 'manual'
  image_url: string | null
  /** The downscaled copy and the original, for <img srcSet> — null when there's no photo. */
  image_srcset: string | null
  /** Framing of the photo in the 16:10 crop, as object-position percentages. */
  image_position: { x: number; y: number }
  category_ids: string[]
  organizer_id?: string
  /** The organization the organizer runs it as — the obec's own one when its admin founded it. */
  organization: OrganizationRef | null
  co_organizer_ids: string[]
  co_organizations: OrganizationRef[]
  municipality_id?: string
  status?: 'active' | 'full' | 'finished' | 'cancelled'
  /** A draft — its creator's alone until published (Events isDraft). */
  is_draft?: boolean
  is_paid?: boolean
  price_cents?: number | null
  is_volunteering?: boolean
  /** A volunteer has signed up — the creator can't take the volunteering mark off any more. */
  volunteering_locked?: boolean
  /** The viewer is the event's creator — its pořadatel, or an admin of the obec running it: they fill
   * in its attendance and decide about its volunteers (Events.creatorForViewer). */
  creator_for_viewer: boolean
  /** The viewer runs it with other organizers — deleting needs their consent (requestEventDeletion). */
  deletion_needs_consent: boolean
  /** The obec stopped co-organizing it — it can never come back to it (leaveCoOrganizingAsObec). */
  obec_left: boolean
  /** The page the event was imported from (lib/import), or null for one made in the app. */
  imported_from: string | null
  /** Versions the generated share images (eventShareImagePath), so an edit shows up in them. */
  updated_at: string | null
}

type PayloadMedia = {
  id: number
  url?: string | null
  width?: number | null
  sizes?: { avatar?: { url?: string | null }; display?: { url?: string | null; width?: number | null } | null }
}
type PayloadOrganization = {
  id: number
  name: string
  type: AnyOrganizationType
  owner?: number | { id: number } | null
  municipality?: number | { id: number } | null
  avatarUrl?: string | null
  description?: string | null
}
type PayloadEvent = {
  id: number
  title: string
  description?: string | null
  dateTime: string
  endDateTime?: string | null
  locationText: string
  lat?: number | null
  lng?: number | null
  accessibilityTags?: string[] | null
  capacity: number
  registrationApprovalMode?: 'auto' | 'manual'
  image?: number | PayloadMedia | null
  imagePositionX?: number | null
  imagePositionY?: number | null
  categories?: (number | { id: number })[] | null
  organizer?: number | { id: number }
  organization?: number | PayloadOrganization | null
  coOrganizers?: (number | { id: number })[] | null
  coOrganizations?: (number | PayloadOrganization)[] | null
  municipality?: number | { id: number }
  status?: EventRow['status']
  isDraft?: boolean
  isPaid?: boolean
  priceCents?: number | null
  isVolunteering?: boolean
  creatorForViewer?: boolean | null
  deletionNeedsConsent?: boolean | null
  volunteeringLocked?: boolean | null
  obecLeftAt?: string | null
  importedFrom?: string | null
  updatedAt?: string
}

/** Only populated (depth ≥ 1) organizations — a bare id is one that's since been deleted. */
const mapOrganization = (o: number | PayloadOrganization | null | undefined): OrganizationRef | null =>
  o && typeof o === 'object'
    ? {
        id: String(o.id),
        name: o.name,
        type: o.type,
        owner_id: relationId(o.owner),
        avatar_url: o.avatarUrl ?? null,
        municipality_id: relationId(o.municipality),
      }
    : null

const mapEvent = (e: PayloadEvent): EventRow => ({
  id: String(e.id),
  title: e.title,
  description: e.description ?? undefined,
  date_time: e.dateTime,
  end_date_time: e.endDateTime ?? null,
  location_text: e.locationText,
  lat: e.lat ?? null,
  lng: e.lng ?? null,
  accessibility_tags: e.accessibilityTags ?? [],
  capacity: e.capacity,
  registration_approval_mode: e.registrationApprovalMode ?? 'manual',
  image_url: typeof e.image === 'object' && e.image ? (e.image.url ?? null) : null,
  image_srcset: typeof e.image === 'object' && e.image ? imageSrcSet(e.image) : null,
  image_position: { x: e.imagePositionX ?? 50, y: e.imagePositionY ?? 50 },
  category_ids: (e.categories ?? []).map(relationId).filter((v): v is string => Boolean(v)),
  organizer_id: relationId(e.organizer) ?? undefined,
  organization: mapOrganization(e.organization),
  co_organizer_ids: (e.coOrganizers ?? []).map(relationId).filter((v): v is string => Boolean(v)),
  co_organizations: (e.coOrganizations ?? []).map(mapOrganization).filter((o): o is OrganizationRef => Boolean(o)),
  municipality_id: relationId(e.municipality) ?? undefined,
  status: e.status,
  is_draft: Boolean(e.isDraft),
  is_paid: e.isPaid,
  price_cents: e.priceCents ?? null,
  is_volunteering: e.isVolunteering,
  creator_for_viewer: Boolean(e.creatorForViewer),
  deletion_needs_consent: Boolean(e.deletionNeedsConsent),
  volunteering_locked: Boolean(e.volunteeringLocked),
  obec_left: Boolean(e.obecLeftAt),
  imported_from: e.importedFrom ?? null,
  updated_at: e.updatedAt ?? null,
})

/** The obce that share one view with `municipalityId` — its mikroregion (Microregions), itself
 * included; just itself when it has none. */
export async function getRegionMunicipalityIds(municipalityId: string): Promise<string[]> {
  const { microregions } = await getReferenceData()
  const region = microregions.find((r) => r.municipalities.some((id) => String(id) === municipalityId))
  const ids = (region?.municipalities ?? []).map(String)
  return ids.includes(municipalityId) ? ids : [municipalityId]
}

export type MunicipalityRegion = {
  id: string
  name: string
  main_municipality_id: string | null
  /** Every obec in the region, the asked-for one included — main obec first, then by name. */
  municipalities: { id: string; name: string }[]
}

/** The mikroregion `municipalityId` belongs to, with its obce's names — null when it stands alone. */
export async function getMunicipalityRegion(municipalityId: string): Promise<MunicipalityRegion | null> {
  const { microregions, municipalities: allMunicipalities } = await getReferenceData()
  const region = microregions.find((r) => r.municipalities.some((id) => String(id) === municipalityId))
  if (!region) return null
  const nameOf = new Map(allMunicipalities.map((m) => [m.id, m.name]))
  const mainId = region.mainMunicipality === null ? null : String(region.mainMunicipality)
  const municipalities = region.municipalities
    .filter((id) => nameOf.has(id))
    .map((id) => ({ id: String(id), name: nameOf.get(id)! }))
    .sort((a, b) => (a.id === mainId ? -1 : b.id === mainId ? 1 : a.name.localeCompare(b.name, 'cs')))
  return { id: String(region.id), name: region.name, main_municipality_id: mainId, municipalities }
}

/** Upcoming (not cancelled) events for some municipalities — an obec and its mikroregion — or, with
 * `null`, across every municipality ("bez obce" users, the "Všechny obce" view) — ordered by date,
 * category populated. Read through /api/events/upcoming, which the CDN caches for everyone. */
export async function getUpcomingEvents(
  municipalityIds: string[] | null,
  /** Signed in: past the CDN (the route's `fresh`), so the viewer's own changes show at once. */
  options?: { fresh?: boolean },
): Promise<EventRow[]> {
  if (municipalityIds && municipalityIds.length === 0) return []
  const params = new URLSearchParams()
  // Sorted, so one mikroregion asked from any of its obce is the same cache entry.
  for (const id of [...new Set(municipalityIds ?? [])].sort((a, b) => Number(a) - Number(b))) {
    params.append('municipality', id)
  }
  if (options?.fresh) params.set('fresh', '1')
  const query = params.toString()
  const result = await get<{ docs: PayloadEvent[] }>(`/events/upcoming${query ? `?${query}` : ''}`)
  return result.docs.map(mapEvent)
}

/** Events this user organizes (any status/date) — "Moje akce" needs these alongside their
 * registrations, since creating an event doesn't register the organizer as an attendee. */
/** Events the user runs or co-organizes — and, for an obec's admin, every event the obec runs or
 * co-organizes: once the obec agrees to co-organize, the event is the obec's as much as the pořadatel's. */
export async function getMyOrganizedEvents(userId: string, administeredMunicipalityIds: string[] = []): Promise<EventRow[]> {
  const params = new URLSearchParams({
    'where[or][0][organizer][equals]': userId,
    'where[or][1][coOrganizers][contains]': userId,
  })
  if (administeredMunicipalityIds.length > 0) {
    const obecWhere = buildWhereParams({
      type: { equals: MUNICIPALITY_ORGANIZATION_TYPE },
      municipality: { in: administeredMunicipalityIds },
    })
    const obecOrganizations = await get<PayloadListResponse<{ id: number }>>(`/organizations?${obecWhere}&depth=0&limit=100`)
    for (const o of obecOrganizations.docs) {
      params.append('where[or][2][organization][in][]', String(o.id))
      params.append('where[or][3][coOrganizations][in][]', String(o.id))
    }
  }
  const where = params.toString()
  const query = buildQuery({ sort: '-dateTime', depth: 1, limit: 200 })
  const result = await get<PayloadListResponse<PayloadEvent>>(`/events?${where}&${query}`)
  return result.docs.map(mapEvent)
}

/** `anonymous`: the caller is signed out — read the CDN-cached public copy (/api/events/:id/public),
 * which is all a signed-out visitor may see anyway. */
export async function getEvent(id: string, options?: { anonymous?: boolean }): Promise<EventRow | null> {
  try {
    const doc = await get<PayloadEvent>(options?.anonymous ? `/events/${id}/public` : `/events/${id}?depth=1`)
    return mapEvent(doc)
  } catch {
    return null
  }
}

type CreateEventInput = {
  title: string
  description: string
  dateTimeIso: string
  endDateTimeIso?: string
  locationText: string
  lat: number
  lng: number
  accessibilityTags?: string[]
  capacity: number
  registrationApprovalMode?: 'auto' | 'manual'
  organizerUserId: string
  municipalityId: string
  coOrganizationIds?: string[]
  categoryIds: string[]
  imageId?: string
  /** Framing of the photo in the 16:10 crop (object-position percentages); centred when omitted. */
  imagePositionX?: number
  imagePositionY?: number
  isVolunteering?: boolean
  isPaid?: boolean
  priceCents?: number
  /** Saved as a draft — published later (Events isDraft). */
  isDraft?: boolean
}

export async function createEvent(input: CreateEventInput): Promise<EventRow> {
  const doc = await post<PayloadEvent>(
    '/events',
    {
      title: input.title,
      description: input.description,
      dateTime: input.dateTimeIso,
      endDateTime: input.endDateTimeIso || undefined,
      locationText: input.locationText,
      lat: input.lat,
      lng: input.lng,
      accessibilityTags: input.accessibilityTags ?? [],
      capacity: input.capacity,
      registrationApprovalMode: input.registrationApprovalMode ?? 'manual',
      organizer: Number(input.organizerUserId),
      municipality: Number(input.municipalityId),
      coOrganizations: input.coOrganizationIds?.length ? input.coOrganizationIds.map(Number) : undefined,
      categories: input.categoryIds.map(Number),
      image: input.imageId ? Number(input.imageId) : undefined,
      imagePositionX: input.imagePositionX ?? 50,
      imagePositionY: input.imagePositionY ?? 50,
      status: 'active',
      isPaid: input.isPaid ?? false,
      priceCents: input.isPaid ? input.priceCents : undefined,
      isVolunteering: input.isVolunteering ?? false,
      isDraft: input.isDraft ?? false,
    },
    { idempotent: true },
  )
  return mapEvent(doc)
}

export async function updateEvent(eventId: string, data: Record<string, unknown>): Promise<EventRow> {
  const doc = await patch<PayloadEvent>(`/events/${eventId}`, data)
  return mapEvent(doc)
}

// --- Registrations ----------------------------------------------------------------------

export type RegistrationRole = 'participant' | 'volunteer'

export type RegistrationRow = {
  id: string
  event_id: string
  user_id: string
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  /** A volunteer helps run the event (an accepted invitation from the pool) — not a participant. */
  role: RegistrationRole
}

export type AttendanceStatus = 'not_marked' | 'attended' | 'no_show' | 'excused'

type PayloadRegistration = {
  id: number
  event: number | { id: number }
  user: number | { id: number }
  status: RegistrationRow['status']
  role?: RegistrationRole | null
  attendanceStatus?: AttendanceStatus
  excuseMessage?: string | null
}

const mapRegistration = (r: PayloadRegistration): RegistrationRow => ({
  id: String(r.id),
  event_id: relationId(r.event)!,
  user_id: relationId(r.user)!,
  status: r.status,
  role: r.role ?? 'participant',
})

export type RegistrationCountRow = { approved: number; pending: number }

/** Approved/pending counts per event from the public counts route — registrations themselves are
 * only readable by the organizer and the obec's admin, so counts can't be derived from them here. */
export async function getRegistrationCounts(eventIds: string[]): Promise<Map<string, RegistrationCountRow>> {
  const counts = new Map<string, RegistrationCountRow>()
  if (eventIds.length === 0) return counts
  const params = new URLSearchParams()
  eventIds.forEach((id) => params.append('event', id))
  const result = await get<{ counts: Record<string, RegistrationCountRow> }>(`/events/registration-counts?${params}`)
  for (const [eventId, row] of Object.entries(result.counts)) counts.set(eventId, row)
  return counts
}

/** Places taken on each of the events (lib/capacity takenPlaces), by event id — for capacity display. */
export async function getTakenPlacesByEvent(
  events: { id: string; registration_approval_mode?: 'auto' | 'manual' }[],
): Promise<Map<string, number>> {
  const counts = await getRegistrationCounts(events.map((e) => e.id))
  const modes = new Map(events.map((e) => [e.id, e.registration_approval_mode]))
  return new Map(Array.from(counts, ([eventId, row]) => [eventId, takenPlaces(row, modes.get(eventId))]))
}

export async function createRegistration(eventId: string, userId: string): Promise<RegistrationRow> {
  // The status is the server's to decide (Registrations) — pending, or approved without approval.
  // depth=0: only the ids are read back (mapRegistration), and populating the event, obec and user
  // happens inside the sign-up's transaction — while the event's row lock is held.
  const doc = await post<PayloadRegistration>('/registrations?depth=0', {
    event: Number(eventId),
    user: Number(userId),
  })
  return mapRegistration(doc)
}

/** Cancels the viewer's own registration — with an excuse to the organizer while there's still
 * time for one (Registrations guardOwnCancellation, REGISTRATION_CUTOFF_HOURS before the start). */
export async function cancelRegistration(registrationId: string, excuseMessage?: string): Promise<void> {
  const excuse = excuseMessage?.trim()
  await patch(
    `/registrations/${registrationId}`,
    excuse ? { status: 'cancelled', excuseMessage: excuse } : { status: 'cancelled' },
  )
}

export type OrganizerContact = { name: string | null; email: string | null; phone: string | null }

/** How to reach the event's pořadatel — only for someone signed up for it (/api/events/:id/organizer-contact). */
export async function getOrganizerContact(eventId: string): Promise<OrganizerContact> {
  return get<OrganizerContact>(`/events/${eventId}/organizer-contact`)
}

export async function updateRegistrationStatus(registrationId: string, status: RegistrationRow['status']): Promise<void> {
  await patch(`/registrations/${registrationId}`, { status })
}

type PayloadCategoryPopulated = {
  id: number
  name: string
  icon?: string | null
  color?: string | null
}
type PayloadEventWithCategory = PayloadEvent & {
  categories?: (number | PayloadCategoryPopulated)[] | null
}
type PayloadRegistrationWithEvent = {
  id: number
  status: RegistrationRow['status']
  attendanceStatus?: AttendanceStatus
  role?: RegistrationRole | null
  event: PayloadEventWithCategory | null
}

export type RegistrationWithEventRow = {
  id: string
  status: RegistrationRow['status']
  attendance_status: AttendanceStatus
  role: RegistrationRole
  events: (EventRow & { categories: CategoryRow[] }) | null
}

/** For MyEvents.tsx — this user's registrations, with the event (and its categories) populated. */
export async function getMyRegistrationsWithEvents(userId: string): Promise<RegistrationWithEventRow[]> {
  const where = buildWhereParams({ user: { equals: userId } })
  const query = buildQuery({ depth: 2, limit: 200 })
  const result = await get<PayloadListResponse<PayloadRegistrationWithEvent>>(`/registrations?${where}&${query}`)

  return result.docs.map((r) => {
    const attendance_status = r.attendanceStatus ?? 'not_marked'
    const role = r.role ?? 'participant'
    if (!r.event || typeof r.event !== 'object')
      return { id: String(r.id), status: r.status, attendance_status, role, events: null }
    const event = mapEvent(r.event)
    const categories: CategoryRow[] = (r.event.categories ?? [])
      .filter((c): c is PayloadCategoryPopulated => typeof c === 'object' && 'name' in c)
      .map((c) => ({ id: String(c.id), name: c.name, icon: c.icon ?? '', color: c.color ?? '' }))
    return {
      id: String(r.id),
      status: r.status,
      attendance_status,
      role,
      events: { ...event, categories },
    }
  })
}

// --- Favorites (Oblíbené) ------------------------------------------------------------

/** Event id → the bookmark's id, for the viewer's own saved events (Favorites reads only them). */
export async function getMyFavoriteIds(): Promise<Map<string, string>> {
  const result = await get<PayloadListResponse<{ id: number; event: number | { id: number } | null }>>(
    `/favorites?${buildQuery({ depth: 0, limit: 500, sort: '-createdAt' })}`,
  )
  const byEvent = new Map<string, string>()
  for (const doc of result.docs) {
    const eventId = relationId(doc.event)
    if (eventId) byEvent.set(eventId, String(doc.id))
  }
  return byEvent
}

export type FavoriteWithEventRow = { id: string; events: EventRow & { categories: CategoryRow[] } }

/** The /oblibene list — newest saved first, the event and its categories populated. An event the
 * viewer can no longer see (cancelled, a draft again) comes back unpopulated and is left out. */
export async function getMyFavoritesWithEvents(): Promise<FavoriteWithEventRow[]> {
  const result = await get<PayloadListResponse<{ id: number; event: PayloadEventWithCategory | number | null }>>(
    `/favorites?${buildQuery({ depth: 2, limit: 500, sort: '-createdAt' })}`,
  )
  return result.docs.flatMap((f) => {
    if (!f.event || typeof f.event !== 'object') return []
    const categories: CategoryRow[] = (f.event.categories ?? [])
      .filter((c): c is PayloadCategoryPopulated => typeof c === 'object' && 'name' in c)
      .map((c) => ({ id: String(c.id), name: c.name, icon: c.icon ?? '', color: c.color ?? '' }))
    return [{ id: String(f.id), events: { ...mapEvent(f.event), categories } }]
  })
}

export async function addFavorite(eventId: string): Promise<string> {
  const doc = await post<{ doc?: { id: number }; id?: number }>('/favorites?depth=0', { event: Number(eventId) })
  return String(doc.doc?.id ?? doc.id)
}

export async function removeFavorite(favoriteId: string): Promise<void> {
  await del(`/favorites/${favoriteId}`)
}

// --- Event feedback -------------------------------------------------------------------

export type EventFeedbackRow = {
  id: string
  registration_id: string
  satisfaction_rating: number
  felt_welcome_rating: number | null
  met_someone_new: boolean
  came_alone: boolean
  comment: string | null
}

type PayloadEventFeedback = {
  id: number
  registration: number | { id: number }
  satisfactionRating: number
  feltWelcomeRating?: number | null
  metSomeoneNew?: boolean | null
  cameAlone?: boolean | null
  comment?: string | null
}

const mapEventFeedback = (f: PayloadEventFeedback): EventFeedbackRow => ({
  id: String(f.id),
  registration_id: relationId(f.registration)!,
  satisfaction_rating: f.satisfactionRating,
  felt_welcome_rating: f.feltWelcomeRating ?? null,
  met_someone_new: Boolean(f.metSomeoneNew),
  came_alone: Boolean(f.cameAlone),
  comment: f.comment ?? null,
})

/** Feedback already left for any of the given registrations, keyed by registration id — for
 * deciding which past attended events still need a feedback prompt. */
export async function getMyFeedbackForRegistrations(registrationIds: string[]): Promise<Map<string, EventFeedbackRow>> {
  const byRegistration = new Map<string, EventFeedbackRow>()
  if (registrationIds.length === 0) return byRegistration
  const where = buildWhereParams({ registration: { in: registrationIds } })
  const result = await get<PayloadListResponse<PayloadEventFeedback>>(`/event-feedback?${where}&depth=0&limit=500`)
  for (const doc of result.docs) {
    const row = mapEventFeedback(doc)
    byRegistration.set(row.registration_id, row)
  }
  return byRegistration
}

export async function submitEventFeedback(input: {
  registrationId: string
  satisfactionRating: number
  feltWelcomeRating?: number
  metSomeoneNew?: boolean
  cameAlone?: boolean
  comment?: string
}): Promise<EventFeedbackRow> {
  const doc = await post<PayloadEventFeedback>(
    '/event-feedback',
    {
      registration: Number(input.registrationId),
      satisfactionRating: input.satisfactionRating,
      feltWelcomeRating: input.feltWelcomeRating,
      metSomeoneNew: input.metSomeoneNew ?? false,
      cameAlone: input.cameAlone ?? false,
      comment: input.comment || undefined,
    },
    { idempotent: true },
  )
  return mapEventFeedback(doc)
}

/** For EventDetail.tsx — pending+approved registrations for one event, with each participant's name. */
export async function getEventRegistrationsWithNames(eventId: string): Promise<
  {
    id: string
    user_id: string
    status: string
    role: RegistrationRole
    full_name: string
    avatar_url: string | null
  }[]
> {
  const where = buildWhereParams({
    event: { equals: eventId },
    status: { in: ['pending', 'approved'] },
  })
  const result = await get<PayloadListResponse<PayloadRegistration>>(`/registrations?${where}&depth=0&limit=500`)

  const userIds = Array.from(new Set(result.docs.map((r) => relationId(r.user)).filter((v): v is string => Boolean(v))))
  const nameById = new Map<string, string>()
  let avatarByUser = new Map<string, string>()
  if (userIds.length) {
    const profileWhere = buildWhereParams({ user: { in: userIds } })
    const profiles = await get<PayloadListResponse<PayloadProfile>>(`/profiles?${profileWhere}&depth=0&limit=500`)
    for (const p of profiles.docs) {
      const uid = relationId(p.user)
      if (uid) nameById.set(uid, p.fullName)
    }
    avatarByUser = await getAvatarUrlsByUser(profiles.docs)
  }

  return result.docs.map((r) => ({
    id: String(r.id),
    user_id: relationId(r.user)!,
    status: r.status,
    role: r.role ?? 'participant',
    full_name: nameById.get(relationId(r.user) ?? '') ?? 'Účastník',
    avatar_url: avatarByUser.get(relationId(r.user) ?? '') ?? null,
  }))
}

/** Whoever runs the event turned this user down or took them off it — for good: signing up again
 * is refused (Registrations), so the detail page says so instead of offering "Přihlásit se". */
export async function wasTurnedAwayFromEvent(eventId: string, userId: string): Promise<boolean> {
  const where = buildWhereParams({
    event: { equals: eventId },
    user: { equals: userId },
    status: { equals: 'rejected' },
  })
  const result = await get<PayloadListResponse<PayloadRegistration>>(`/registrations?${where}&depth=0&limit=1`)
  return result.docs.length > 0
}

export async function getOrganizerName(userId: string): Promise<string | null> {
  const where = buildWhereParams({ user: { equals: userId } })
  const result = await get<PayloadListResponse<PayloadProfile>>(`/profiles?${where}&limit=1&depth=0`)
  return result.docs[0]?.fullName ?? null
}

export type ManageRegistrationRow = {
  id: string
  status: RegistrationRow['status']
  role: RegistrationRole
  attendance_status: AttendanceStatus
  user_id: string
  full_name: string
  phone: string | null
  avatar_url: string | null
  /** The registrant's excuse, sent with cancelling their registration. */
  excuse_message: string | null
}

/** For ManageEvent.tsx — every registration for one event (any status), with name+phone. */
export async function getEventRegistrationsForManage(eventId: string): Promise<ManageRegistrationRow[]> {
  const where = buildWhereParams({ event: { equals: eventId } })
  const result = await get<PayloadListResponse<PayloadRegistration>>(`/registrations?${where}&depth=0&limit=500&sort=createdAt`)

  const userIds = Array.from(new Set(result.docs.map((r) => relationId(r.user)).filter((v): v is string => Boolean(v))))
  const infoById = new Map<string, { fullName: string; phone: string | null }>()
  let avatarByUser = new Map<string, string>()
  if (userIds.length) {
    const profileWhere = buildWhereParams({ user: { in: userIds } })
    const profiles = await get<PayloadListResponse<PayloadProfile>>(`/profiles?${profileWhere}&depth=0&limit=500`)
    for (const p of profiles.docs) {
      const uid = relationId(p.user)
      if (uid) infoById.set(uid, { fullName: p.fullName, phone: p.phone ?? null })
    }
    avatarByUser = await getAvatarUrlsByUser(profiles.docs)
  }

  return result.docs.map((r) => {
    const uid = relationId(r.user)!
    const info = infoById.get(uid)
    return {
      id: String(r.id),
      status: r.status,
      role: r.role ?? 'participant',
      attendance_status: r.attendanceStatus ?? 'not_marked',
      user_id: uid,
      full_name: info?.fullName ?? 'Účastník',
      phone: info?.phone ?? null,
      avatar_url: avatarByUser.get(uid) ?? null,
      excuse_message: r.excuseMessage ?? null,
    }
  })
}

/** The event's pořadatel marks what actually happened, on the manage-event page — once, for good;
 * an admin of the obec may correct a participant's later. Who marked it and when the server sets
 * itself (Registrations lockAttendanceOnceMarked). */
export async function updateAttendance(registrationId: string, attendanceStatus: AttendanceStatus): Promise<void> {
  await patch(`/registrations/${registrationId}`, { attendanceStatus })
}

/** For the manage-event page — how reliably each participant signed up turns up, by user id
 * (/api/events/:id/reliability, only for whoever runs the event). */
export async function getEventReliability(eventId: string): Promise<Map<string, ReliabilityRecord>> {
  const records = await get<Record<string, ReliabilityRecord>>(`/events/${eventId}/reliability`)
  return new Map(Object.entries(records))
}

export type EventSmsPreview =
  | { sms: false }
  /** `overage` and `remaining` only for an admin of the obec or the platform. */
  | { sms: true; wanted: number; texted: number; overage?: number; remaining?: number }

/** What cancelling the event would text as things stand — for the cancel dialog
 * (/api/events/:id/sms-preview, only for whoever may cancel it). */
export async function getEventSmsPreview(eventId: string): Promise<EventSmsPreview> {
  return get<EventSmsPreview>(`/events/${eventId}/sms-preview`)
}

/** The viewer's own reliability — their profile's "Vaše docházka" (/api/account/reliability). */
export async function getMyReliability(): Promise<ReliabilityRecord> {
  return get<ReliabilityRecord>('/account/reliability')
}

// --- Profiles -----------------------------------------------------------------------

export type ProfileRow = {
  id: string
  full_name: string
  avatar_url: string | null
  phone: string | null
  notify_email: boolean
  notify_in_app: boolean
  /** Circles of notifications switched off by e-mail (Profiles.emailMuted) — the app gets them all. */
  email_muted: string[]
  /** Chose SMS (Profiles.notifySms) — off unless they did. */
  notify_sms: boolean
  municipality_id: string | null
  onboarding_completed: boolean
  date_of_birth: string | null
  gender: string | null
  interests: string[] | null
  is_volunteer: boolean
  volunteer_focus: string[] | null
  volunteer_note: string | null
  volunteer_since: string | null
  volunteer_allow_email: boolean
  volunteer_contact_email: string | null
  volunteer_allow_phone: boolean
  volunteer_contact_phone: string | null
  /** Where they help as a volunteer — the obec that puts them on the volunteer map. */
  volunteer_municipality_id: string | null
}

type PayloadProfile = {
  id: number
  user: number | { id: number }
  fullName: string
  avatar?: number | PayloadMedia | null
  phone?: string | null
  notifyEmail?: boolean
  notifyInApp?: boolean
  notifySms?: boolean
  emailMuted?: string[] | null
  municipality?: number | { id: number } | null
  onboardingCompleted?: boolean
  dateOfBirth?: string | null
  gender?: string | null
  interests?: (number | { id: number })[] | null
  isVolunteer?: boolean
  volunteerFocus?: string[] | null
  volunteerNote?: string | null
  volunteerSince?: string | null
  volunteerAllowEmail?: boolean | null
  volunteerContactEmail?: string | null
  volunteerAllowPhone?: boolean | null
  volunteerContactPhone?: string | null
  volunteerMunicipality?: number | { id: number } | null
}

/** The square avatar crop, else the original — a photo smaller than the crop gets no crop. */
const avatarUrlOf = (media: number | PayloadMedia | null | undefined): string | null =>
  media && typeof media === 'object' ? (media.sizes?.avatar?.url ?? media.url ?? null) : null

/** Avatar URL per user id for a batch of depth-0 profiles — one media query instead of
 * populating each profile's relations (which would also drag their user docs along). */
async function getAvatarUrlsByUser(profiles: PayloadProfile[]): Promise<Map<string, string>> {
  const urls = new Map<string, string>()
  const mediaIds = profiles.map((p) => relationId(p.avatar as number | null)).filter((v): v is string => Boolean(v))
  if (mediaIds.length === 0) return urls
  const where = buildWhereParams({ id: { in: mediaIds } })
  const media = await get<PayloadListResponse<PayloadMedia>>(`/media?${where}&depth=0&limit=500`)
  const urlByMedia = new Map(media.docs.map((m) => [String(m.id), avatarUrlOf(m)]))
  for (const p of profiles) {
    const uid = relationId(p.user)
    const url = urlByMedia.get(relationId(p.avatar as number | null) ?? '')
    if (uid && url) urls.set(uid, url)
  }
  return urls
}

const mapProfile = (p: PayloadProfile): ProfileRow => ({
  id: String(p.id),
  full_name: p.fullName,
  avatar_url: avatarUrlOf(p.avatar),
  phone: p.phone ?? null,
  notify_email: p.notifyEmail ?? true,
  notify_in_app: p.notifyInApp ?? true,
  email_muted: p.emailMuted ?? [],
  notify_sms: p.notifySms === true,
  municipality_id: relationId(p.municipality),
  onboarding_completed: Boolean(p.onboardingCompleted),
  date_of_birth: p.dateOfBirth ?? null,
  gender: p.gender ?? null,
  interests: p.interests?.map((i) => relationId(i)!).filter(Boolean) ?? null,
  is_volunteer: Boolean(p.isVolunteer),
  volunteer_focus: p.volunteerFocus ?? null,
  volunteer_note: p.volunteerNote ?? null,
  volunteer_since: p.volunteerSince ?? null,
  volunteer_allow_email: Boolean(p.volunteerAllowEmail),
  volunteer_contact_email: p.volunteerContactEmail ?? null,
  volunteer_allow_phone: Boolean(p.volunteerAllowPhone),
  volunteer_contact_phone: p.volunteerContactPhone ?? null,
  volunteer_municipality_id: relationId(p.volunteerMunicipality),
})

export type VolunteerRow = {
  id: string
  user_id: string
  full_name: string
  avatar_url: string | null
  /** Where they help — the obec that puts them on the volunteer map. */
  location: { id: string; name: string; lat: number; lng: number } | null
  /** Only the channels the volunteer allowed — null otherwise. */
  phone: string | null
  email: string | null
  volunteer_focus: string[] | null
  volunteer_note: string | null
  volunteer_since: string | null
  /** Their average rating from organizers, once anyone has rated them. */
  rating: { average: number; count: number } | null
  /** The viewer may take them off the pool (a platform admin, or an admin of the obec they help in). */
  can_remove: boolean
}

export type VolunteerDetail = {
  volunteer: VolunteerRow
  /** The viewer is the volunteer themselves. */
  is_self: boolean
  ratings: {
    id: string
    rating: number
    comment: string | null
    event_id: string
    event_title: string
    rated_by_name: string
    created_at: string
    /** Only ever set for the volunteer themselves — where their complaint about the rating stands. */
    complaint_status: ReviewComplaintStatus
    can_complain: boolean
    /** A complaint about it is decided by the platform admin (the obec is a party), not the obec. */
    decided_by_platform: boolean
  }[]
  events: {
    id: string
    title: string
    date_time: string
    location_text: string | null
    upcoming: boolean
    attended: boolean
  }[]
}

/** A volunteer's card — for the volunteer themselves and anyone who organizes. Null once they've left
 * the pool (the card disappears with it). */
export async function getVolunteerDetail(userId: string): Promise<VolunteerDetail | null> {
  try {
    return await get<VolunteerDetail>(`/volunteers/${userId}`)
  } catch (error) {
    if (error instanceof PayloadApiError && error.status === 404) return null
    throw error
  }
}

export type VolunteerRatingRow = {
  id: string
  registration_id: string
  rating: number
  comment: string | null
}

/** The ratings the pořadatel gave this event's volunteers, by registration. */
export async function getVolunteerRatingsForEvent(eventId: string): Promise<Map<string, VolunteerRatingRow>> {
  const where = buildWhereParams({ event: { equals: eventId } })
  const result = await get<
    PayloadListResponse<{
      id: number
      registration: number | { id: number }
      rating: number
      comment?: string | null
    }>
  >(`/volunteer-ratings?${where}&depth=0&limit=200`)
  return new Map(
    result.docs.map((r) => [
      relationId(r.registration)!,
      {
        id: String(r.id),
        registration_id: relationId(r.registration)!,
        rating: r.rating,
        comment: r.comment ?? null,
      },
    ]),
  )
}

/** Rates a volunteer who helped on the event — once, for good. */
export async function rateVolunteer(registrationId: string, rating: number, comment: string): Promise<void> {
  await post('/volunteer-ratings', {
    registration: Number(registrationId),
    rating,
    comment: comment.trim() || undefined,
  })
}

/** The whole platform's volunteer pool, for whoever organizes anywhere — through the scoped
 * /admin/volunteers endpoint, since the volunteer fields on a profile are the volunteer's own. */
export async function getVolunteers(): Promise<VolunteerRow[]> {
  const result = await get<{ docs: VolunteerRow[] }>('/admin/volunteers')
  return result.docs
}

/** Takes someone off the pool (misuse, or they asked by phone) — joining is only ever their own. */
export async function removeVolunteer(userId: string): Promise<void> {
  await post('/admin/volunteers', { userId: Number(userId), isVolunteer: false })
}

// --- Invitations into the volunteer pool (PoolInvitations) ------------------------------------

export type PoolInvitationStatus = 'pending' | 'accepted' | 'declined' | 'withdrawn'

export type PoolInvitationAdminRow = {
  id: string
  user_id: string
  full_name: string
  status: PoolInvitationStatus
  created_at: string
}

/** For the obec's admin: residents matching `q` who could be invited, and the obec's invitations. */
export async function getPoolInvitationsForAdmin(
  municipalityId: string,
  q = '',
): Promise<{
  candidates: { user_id: string; full_name: string }[]
  invitations: PoolInvitationAdminRow[]
}> {
  const params = new URLSearchParams({ municipality: municipalityId, q })
  return get(`/admin/pool-invitations?${params}`)
}

export async function inviteIntoPool(userId: string, municipalityId: string, message: string): Promise<void> {
  await post('/pool-invitations', {
    user: Number(userId),
    municipality: Number(municipalityId),
    message: message.trim() || null,
  })
}

export async function withdrawPoolInvitation(id: string): Promise<void> {
  await patch(`/pool-invitations/${id}`, { status: 'withdrawn' })
}

export type MyPoolInvitationRow = {
  id: string
  municipality_id: string
  municipality_name: string
  message: string | null
}

type PayloadPoolInvitation = {
  id: number
  municipality: number | { id: number; name: string }
  message?: string | null
}

/** Invitations into the pool still waiting for this user's answer. */
export async function getMyPoolInvitations(userId: string): Promise<MyPoolInvitationRow[]> {
  const where = buildWhereParams({ user: { equals: userId }, status: { equals: 'pending' } })
  const result = await get<PayloadListResponse<PayloadPoolInvitation>>(`/pool-invitations?${where}&depth=1&limit=20`)
  return result.docs.map((i) => ({
    id: String(i.id),
    municipality_id: relationId(i.municipality) ?? '',
    municipality_name: typeof i.municipality === 'object' ? i.municipality.name : '',
    message: i.message ?? null,
  }))
}

/** Accepting is joining the pool (the profile's volunteer form) — this only says no. */
export async function declinePoolInvitation(id: string): Promise<void> {
  await patch(`/pool-invitations/${id}`, { status: 'declined' })
}

// --- Volunteer invitations --------------------------------------------------------------------

/** Asks a volunteer from the pool to help run the event — they're on it once they accept. */
export async function inviteVolunteer(eventId: string, volunteerUserId: string, message: string): Promise<void> {
  await post('/volunteer-invitations', {
    event: Number(eventId),
    volunteer: Number(volunteerUserId),
    message: message.trim() || undefined,
  })
}

export type VolunteerInvitationRow = {
  id: string
  event_id: string
  event_title: string
  event_date_time: string | null
  event_location: string | null
  invited_by_name: string
  message: string | null
}

type PayloadVolunteerInvitation = {
  id: number
  event: number | { id: number; dateTime: string; locationText?: string | null } | null
  eventTitle: string
  invitedBy: number | { id: number }
  message?: string | null
}

/** The volunteer's own invitations still waiting for their answer, soonest event first. */
export async function getMyVolunteerInvitations(userId: string): Promise<VolunteerInvitationRow[]> {
  // Only invitations — the volunteer's own offers to help are the creator's to answer.
  const where = buildWhereParams({
    volunteer: { equals: userId },
    status: { equals: 'pending' },
    kind: { equals: 'invitation' },
  })
  const result = await get<PayloadListResponse<PayloadVolunteerInvitation>>(`/volunteer-invitations?${where}&depth=1&limit=100`)
  const names = await getFullNamesByUserIds([
    ...new Set(result.docs.map((r) => relationId(r.invitedBy)).filter((v): v is string => Boolean(v))),
  ])
  return result.docs
    .map((r) => {
      const event = typeof r.event === 'object' ? r.event : null
      return {
        id: String(r.id),
        event_id: relationId(r.event) ?? '',
        event_title: r.eventTitle,
        event_date_time: event?.dateTime ?? null,
        event_location: event?.locationText ?? null,
        invited_by_name: names.get(relationId(r.invitedBy) ?? '') ?? 'Pořadatel',
        message: r.message ?? null,
      }
    })
    .filter((r) => !r.event_date_time || new Date(r.event_date_time).getTime() > Date.now())
    .sort((a, b) => (a.event_date_time ?? '').localeCompare(b.event_date_time ?? ''))
}

/** Accepting puts the volunteer on the event (VolunteerInvitations applyDecision). */
export async function decideVolunteerInvitation(invitationId: string, accept: boolean): Promise<void> {
  await patch(`/volunteer-invitations/${invitationId}`, {
    status: accept ? 'accepted' : 'declined',
  })
}

// --- Offering to help as a volunteer (VolunteerInvitations kind "application") ----------------

/** Someone from the pool offers to help on an event flagged as volunteering — its creator answers. */
export async function offerVolunteerHelp(eventId: string, message: string): Promise<void> {
  await post('/volunteer-invitations', {
    kind: 'application',
    event: Number(eventId),
    message: message.trim() || undefined,
  })
}

/** The volunteer takes back an offer the creator hasn't answered yet. */
export async function withdrawVolunteerOffer(applicationId: string): Promise<void> {
  await patch(`/volunteer-invitations/${applicationId}`, { status: 'withdrawn' })
}

export type MyVolunteerRequest = {
  id: string
  /** "invitation": the creator asked them; "application": they offered to help. */
  kind: 'invitation' | 'application'
  status: 'pending' | 'accepted' | 'declined' | 'withdrawn'
  message: string | null
}

/** What stands between the viewer and helping on the event — a pending invitation or offer, or (so
 * they aren't left guessing) the creator having turned their last offer down. Null when nothing. */
export async function getMyVolunteerRequestForEvent(eventId: string, userId: string): Promise<MyVolunteerRequest | null> {
  const where = buildWhereParams({ event: { equals: eventId }, volunteer: { equals: userId } })
  const result = await get<
    PayloadListResponse<{
      id: number
      kind?: MyVolunteerRequest['kind']
      status: MyVolunteerRequest['status']
      message?: string | null
    }>
  >(`/volunteer-invitations?${where}&depth=0&sort=-createdAt&limit=10`)
  const row =
    result.docs.find((r) => r.status === 'pending') ??
    result.docs.find((r) => r.kind === 'application' && r.status === 'declined')
  if (!row) return null
  return {
    id: String(row.id),
    kind: row.kind ?? 'invitation',
    status: row.status,
    message: row.message ?? null,
  }
}

export type VolunteerOfferRow = {
  id: string
  user_id: string
  full_name: string
  avatar_url: string | null
  message: string | null
  volunteer_focus: string[] | null
  /** Their average from organizers — what the creator weighs the offer by. */
  rating: { average: number; count: number } | null
  created_at: string
}

export type PendingVolunteerInvitationRow = {
  id: string
  user_id: string
  full_name: string
  created_at: string
}

/** Invitations the event's creator sent that are still waiting on the volunteer — they may take one
 * back (sent by mistake, or no longer needed). */
export async function getPendingVolunteerInvitationsForEvent(eventId: string): Promise<PendingVolunteerInvitationRow[]> {
  const where = buildWhereParams({
    event: { equals: eventId },
    kind: { equals: 'invitation' },
    status: { equals: 'pending' },
  })
  const result = await get<PayloadListResponse<{ id: number; volunteer: number | { id: number }; createdAt: string }>>(
    `/volunteer-invitations?${where}&depth=0&sort=createdAt&limit=100`,
  )
  const userIds = [...new Set(result.docs.map((r) => relationId(r.volunteer)).filter((v): v is string => Boolean(v)))]
  const names = new Map<string, string>()
  if (userIds.length > 0) {
    const profiles = await get<PayloadListResponse<{ user: number | { id: number }; fullName: string }>>(
      `/profiles?${buildWhereParams({ user: { in: userIds } })}&depth=0&limit=100`,
    )
    for (const p of profiles.docs) names.set(relationId(p.user) ?? '', p.fullName)
  }
  return result.docs.map((r) => ({
    id: String(r.id),
    user_id: relationId(r.volunteer) ?? '',
    full_name: names.get(relationId(r.volunteer) ?? '') ?? 'Dobrovolník',
    created_at: r.createdAt,
  }))
}

export async function withdrawVolunteerInvitation(invitationId: string): Promise<void> {
  await patch(`/volunteer-invitations/${invitationId}`, { status: 'withdrawn' })
}

/** Pending offers to help on the event, oldest first — each with the volunteer's card from the pool
 * (name, photo, ratings). For everyone running it; the creator answers them. */
export async function getVolunteerOffersForEvent(eventId: string): Promise<VolunteerOfferRow[]> {
  const where = buildWhereParams({
    event: { equals: eventId },
    kind: { equals: 'application' },
    status: { equals: 'pending' },
  })
  const result = await get<
    PayloadListResponse<{
      id: number
      volunteer: number | { id: number }
      message?: string | null
      createdAt: string
    }>
  >(`/volunteer-invitations?${where}&depth=0&sort=createdAt&limit=100`)
  return Promise.all(
    result.docs.map(async (r) => {
      const userId = relationId(r.volunteer) ?? ''
      const card = await getVolunteerDetail(userId).catch(() => null)
      return {
        id: String(r.id),
        user_id: userId,
        full_name: card?.volunteer.full_name ?? 'Dobrovolník',
        avatar_url: card?.volunteer.avatar_url ?? null,
        message: r.message ?? null,
        volunteer_focus: card?.volunteer.volunteer_focus ?? null,
        rating: card?.volunteer.rating ?? null,
        created_at: r.createdAt,
      }
    }),
  )
}

/** Which of these events the volunteer is already on — registered (as a volunteer or participant,
 * approved or waiting) — so the pool's "Pozvat" doesn't offer them. */
export async function getEventIdsUserIsOn(userId: string, eventIds: string[]): Promise<Set<string>> {
  if (eventIds.length === 0) return new Set()
  const where = buildWhereParams({
    user: { equals: userId },
    status: { in: ['pending', 'approved'] },
    event: { in: eventIds },
  })
  const result = await get<PayloadListResponse<{ event: number | { id: number } }>>(`/registrations?${where}&depth=0&limit=200`)
  return new Set(result.docs.map((r) => relationId(r.event)!).filter(Boolean))
}

/** Which of these events the volunteer already has a pending invitation or offer to help for — so
 * the pool's "Pozvat" doesn't offer them twice. */
export async function getPendingVolunteerInvitationEventIds(volunteerUserId: string, eventIds: string[]): Promise<Set<string>> {
  if (eventIds.length === 0) return new Set()
  const where = buildWhereParams({
    volunteer: { equals: volunteerUserId },
    status: { equals: 'pending' },
    event: { in: eventIds },
  })
  const result = await get<PayloadListResponse<{ event: number | { id: number } }>>(
    `/volunteer-invitations?${where}&depth=0&limit=200`,
  )
  return new Set(result.docs.map((r) => relationId(r.event)!).filter(Boolean))
}

export type VolunteerShiftRow = {
  registration_id: string
  event_id: string
  title: string
  date_time: string
  /** Leaving the pool turns the volunteer into a participant only where a place is free — on a full
   * event they'd drop off it (Profiles handleLeavingPool). */
  full: boolean
}

/** The upcoming events the user helps on as a volunteer. */
export async function getMyVolunteerShifts(userId: string): Promise<VolunteerShiftRow[]> {
  const where = buildWhereParams({
    user: { equals: userId },
    role: { equals: 'volunteer' },
    status: { in: ['pending', 'approved'] },
  })
  const result = await get<PayloadListResponse<PayloadRegistration & { event: number | PayloadEvent }>>(
    `/registrations?${where}&depth=1&limit=100`,
  )
  const upcoming = result.docs
    .flatMap((r) =>
      typeof r.event === 'object' && r.event && r.event.status !== 'cancelled'
        ? [{ registration_id: String(r.id), event: r.event }]
        : [],
    )
    .filter((r) => new Date(r.event.dateTime).getTime() > Date.now())
  const counts = await getRegistrationCounts(upcoming.map((r) => String(r.event.id)))
  return upcoming
    .map(({ registration_id, event }) => ({
      registration_id,
      event_id: String(event.id),
      title: event.title,
      date_time: event.dateTime,
      full: (counts.get(String(event.id))?.approved ?? 0) >= event.capacity,
    }))
    .sort((a, b) => a.date_time.localeCompare(b.date_time))
}

/** Display names for a list of user ids (e.g. co-organizers on an event detail page). */
export const getFullNamesByUserIds = fullNamesByUserIds

/** An organization that can be invited to co-organize — with its own photo/logo, if it has one. */
export type CoOrganizerCandidate = OrganizationRef & { avatar_url: string | null }

/** For CoOrganizerPicker — every organization of this obec and its mikroregion that can be invited
 * to co-organize: the obec's own first, then the neighbouring obce, then the pořadatelé's (never the
 * requester's own). */
export async function listCoOrganizerCandidates(
  municipalityId: string,
  /** The event being edited — lets whoever may edit it list them, a neighbour from the mikroregion too. */
  eventId?: string,
): Promise<CoOrganizerCandidate[]> {
  const params = new URLSearchParams({ municipalityId, ...(eventId ? { eventId } : {}) })
  const result = await get<{ docs: CoOrganizerCandidate[] }>(`/events/co-organizer-candidates?${params}`)
  return result.docs
}

/** Whether onboarding has to ask for the obec — only for a Google sign-up, which skips the
 * registration form's map, and only while the profile has none. */
export async function needsOnboardingMunicipality(): Promise<boolean> {
  const result = await get<{ needed: boolean }>('/auth/onboarding-municipality')
  return result.needed
}

/** Whether onboarding opens with the e-mail code step (a password sign-up that hasn't entered it). */
export type EmailVerificationState = { needed: boolean; email: string; codeSentAt: string | null }

export async function getEmailVerificationState(): Promise<EmailVerificationState> {
  return get<EmailVerificationState>('/auth/email-verification')
}

/** Proves the address with the code from the e-mail — throws PayloadApiError with the reason. */
export async function verifyEmailCode(code: string): Promise<void> {
  await post('/auth/email-verification', { code })
}

export async function resendEmailCode(): Promise<void> {
  await post('/auth/email-verification/resend', {})
}

/** Files a Google sign-up under the obec picked in onboarding (profile + "participant" role). */
export async function setOnboardingMunicipality(municipalityId: string): Promise<void> {
  await post('/auth/onboarding-municipality', { municipality: municipalityId })
}

export async function getMyProfile(userId: string): Promise<ProfileRow | null> {
  const where = buildWhereParams({ user: { equals: userId } })
  // depth=1 for the avatar's URL; every other relation is read through relationId, object or not.
  const result = await get<PayloadListResponse<PayloadProfile>>(`/profiles?${where}&limit=1&depth=1`)
  return result.docs[0] ? mapProfile(result.docs[0]) : null
}

export async function updateProfile(profileId: string, data: Record<string, unknown>): Promise<ProfileRow> {
  const doc = await patch<PayloadProfile>(`/profiles/${profileId}`, data)
  return mapProfile(doc)
}

const PROFILE_PHOTO_ALT = 'Profilová fotka'

/** Uploads a new profile photo and puts it on the profile. Its alt is neutral, never the person's
 * name: media rows are readable by id, which would make the uploads a directory of names. */
export async function setProfileAvatar(profileId: string, file: File): Promise<void> {
  const uploaded = await uploadFile<{ id: number }>('media', file, { alt: PROFILE_PHOTO_ALT })
  await patch(`/profiles/${profileId}`, { avatar: uploaded.id })
}

export async function removeProfileAvatar(profileId: string): Promise<void> {
  await patch(`/profiles/${profileId}`, { avatar: null })
}

// --- User roles -----------------------------------------------------------------------

export type AppRole = 'municipality_admin' | 'organizer' | 'prescriber'

type PayloadUserRole = { id: number; role: AppRole; municipality: number | { id: number } }

export async function getMyRoles(userId: string): Promise<AppRole[]> {
  const where = buildWhereParams({ user: { equals: userId } })
  const result = await get<PayloadListResponse<PayloadUserRole>>(`/user-roles?${where}&limit=100&depth=0`)
  return result.docs.map((r) => r.role)
}

async function getMyRoleMunicipalityIds(userId: string, role: AppRole): Promise<string[]> {
  const where = buildWhereParams({ user: { equals: userId }, role: { equals: role } })
  const result = await get<PayloadListResponse<PayloadUserRole>>(`/user-roles?${where}&limit=100&depth=0`)
  return result.docs.map((r) => String(typeof r.municipality === 'object' ? r.municipality.id : r.municipality))
}

/** Every municipality this user administers (all of their "municipality_admin" user-roles). */
export function getMyAdministeredMunicipalityIds(userId: string): Promise<string[]> {
  return getMyRoleMunicipalityIds(userId, 'municipality_admin')
}

/** Every municipality where this user holds the "organizer" role. */
export function getMyOrganizerMunicipalityIds(userId: string): Promise<string[]> {
  return getMyRoleMunicipalityIds(userId, 'organizer')
}

/** Of `municipalityIds`, the ones that let their organizers found events — not "municipality_only"
 * (Events canCreateEvent). */
export async function getMunicipalityIdsOpenToOrganizers(municipalityIds: string[]): Promise<string[]> {
  if (municipalityIds.length === 0) return []
  const where = buildWhereParams({
    id: { in: municipalityIds },
    rulesForCreation: { not_equals: 'municipality_only' },
  })
  const result = await get<PayloadListResponse<PayloadMunicipality>>(`/municipalities?${where}&limit=200&depth=0`)
  return result.docs.map((m) => String(m.id))
}

// --- Organizer / volunteering-flag requests ----------------------------------------------

export type RequestStatus = 'pending' | 'approved' | 'rejected'

type PayloadOrganizerRequest = {
  id: number
  status: RequestStatus
  municipality: number | { id: number }
  kind?: OrganizerRequestKind | null
}

/** The organizer-role request(s) this user has made — for showing pending/approved/rejected
 * status on their profile (brief §3 "Upozornění jde uživateli v obou případech"). */
export async function getMyOrganizerRequests(
  userId: string,
): Promise<{ id: string; status: RequestStatus; municipality_id: string; kind: OrganizerRequestKind }[]> {
  const where = buildWhereParams({ user: { equals: userId } })
  const query = buildQuery({ sort: '-createdAt', depth: 0, limit: 50 })
  const result = await get<PayloadListResponse<PayloadOrganizerRequest>>(`/organizer-requests?${where}&${query}`)
  return result.docs.map((r) => ({
    id: String(r.id),
    status: r.status,
    municipality_id: relationId(r.municipality)!,
    kind: r.kind ?? ORGANIZER_ROLE_KIND,
  }))
}

/** `reason` — the applicant's own words on why the obec should let them organize events there;
 * `organization` — who they'll organize as, created for them once the obec approves. */
/** A message from the event's team to everyone signed up (POST /api/events/:id/message). */
export type ResidentMessagesOverview = {
  residents: number
  left: number
  messages: { id: string; title: string; message: string; createdAt: string; sentAt: string | null; recipients: number | null }[]
}

/** What the obec wrote to its residents (GET /api/municipalities/:id/messages). */
export async function getResidentMessages(municipalityId: string): Promise<ResidentMessagesOverview> {
  return get<ResidentMessagesOverview>(`/municipalities/${municipalityId}/messages`)
}

export async function sendResidentMessage(municipalityId: string, input: { title: string; message: string }): Promise<void> {
  await post(`/municipalities/${municipalityId}/messages`, input, { idempotent: true })
}

export async function sendEventMessage(eventId: string, message: string): Promise<{ recipients: number }> {
  return post<{ recipients: number }>(`/events/${eventId}/message`, { message }, { idempotent: true })
}

/** Takes back the signed-in user's own request while it still waits for the obec. */
export async function withdrawOrganizerRequest(requestId: string): Promise<void> {
  await del(`/organizer-requests/${requestId}`)
}

/** Accepts what goes with organizing: the terms, the processing terms, and being 18 — confirmed by e-mail. */
export async function acceptOrganizerTerms(): Promise<void> {
  await post('/account/organizer-terms', { accept: true, adult: true })
}

/** Whether the signed-in user may found events as far as the terms go (the server checks too). */
export async function hasOrganizerTerms(): Promise<boolean> {
  return (await get<{ accepted: boolean }>('/account/organizer-terms')).accepted
}

export async function requestOrganizerRole(
  userId: string,
  municipalityId: string,
  reason: string,
  organization: { name: string; type: OrganizationType },
  /** Ask for the obec's (and its mikroregion's) volunteer pool too — the obec decides separately. */
  volunteerAccess = false,
): Promise<string> {
  const created = await post<{ id: number }>(
    '/organizer-requests',
    {
      user: Number(userId),
      municipality: Number(municipalityId),
      reason,
      organizationName: organization.name,
      organizationType: organization.type,
      volunteerAccessRequested: volunteerAccess,
    },
    { idempotent: true },
  )
  return String(created.id)
}

/** An organizer asks the obec for its volunteer pool — they already hold the role there. */
export async function requestVolunteerAccess(userId: string, municipalityId: string, reason: string): Promise<string> {
  const created = await post<{ id: number }>(
    '/organizer-requests',
    {
      user: Number(userId),
      municipality: Number(municipalityId),
      kind: VOLUNTEER_ACCESS_KIND,
      reason: reason || undefined,
    },
    { idempotent: true },
  )
  return String(created.id)
}

/** Obce whose volunteer pool this user reaches as an organizer (UserRoles.volunteerAccess). The
 * obce they administer always reach theirs. */
export async function getMyVolunteerAccessMunicipalityIds(userId: string): Promise<string[]> {
  const where = buildWhereParams({ user: { equals: userId }, role: { equals: 'organizer' }, volunteerAccess: { equals: true } })
  const result = await get<PayloadListResponse<PayloadUserRole>>(`/user-roles?${where}&limit=100&depth=0`)
  return result.docs.map((r) => String(typeof r.municipality === 'object' ? r.municipality.id : r.municipality))
}

// --- Consented deletion of a co-organized event ---------------------------------------------

export type EventDeletionRequestStatus =
  'pending' | 'approved' | 'rejected' | 'expired' | 'requester-removed' | 'escalated' | 'escalation-rejected'

export type EventDeletionRequestRow = {
  id: string
  status: EventDeletionRequestStatus
  requested_by_id: string
  /** Asked for a neighbouring obec co-organizing the event — the obec leaves, any of its admins answers. */
  requester_municipality_id: string | null
  approver_ids: string[]
  /** Neighbouring obce co-organizing the event that have to consent, and those that have. */
  neighbour_ids: string[]
  neighbour_approved_ids: string[]
  approved_by_ids: string[]
  /** The spolupořadatel who refused — after that the requester may turn to the obec. */
  rejected_by_id: string | null
  /** The obec co-organizes the event — one of its admins has to consent for it too. */
  municipality_consent: boolean
  municipality_approved: boolean
  /** The others' deadline; once escalated, the event's start (the obec's). */
  expires_at: string
  /** Lapsed with nobody having answered (and never taken to the obec) — the requester may turn to it. */
  unanswered: boolean
}

type PayloadEventDeletionRequest = {
  id: number
  status: EventDeletionRequestStatus
  requestedBy: number | { id: number }
  requesterMunicipality?: number | { id: number } | null
  approvers?: (number | { id: number })[] | null
  neighbourMunicipalities?: (number | { id: number })[] | null
  neighbourApproved?: (number | { id: number })[] | null
  approvedBy?: (number | { id: number })[] | null
  rejectedBy?: number | { id: number } | null
  municipalityConsent?: boolean | null
  municipalityApprovedBy?: number | { id: number } | null
  expiresAt: string
  escalatedAt?: string | null
  decidedBy?: number | { id: number } | null
}

/** The event's latest request to delete it, whatever became of it — still open, refused (its
 * requester may turn to the obec), with the obec, or settled. Lapsed ones read back "expired". */
export async function getLatestEventDeletionRequest(eventId: string): Promise<EventDeletionRequestRow | null> {
  const where = buildWhereParams({ event: { equals: eventId } })
  const result = await get<PayloadListResponse<PayloadEventDeletionRequest>>(
    `/event-deletion-requests?${where}&depth=0&limit=1&sort=-createdAt`,
  )
  const r = result.docs[0]
  if (!r) return null
  const ids = (v: PayloadEventDeletionRequest['approvers']) => (v ?? []).map(relationId).filter((x): x is string => Boolean(x))
  return {
    id: String(r.id),
    status: r.status,
    requested_by_id: relationId(r.requestedBy)!,
    requester_municipality_id: relationId(r.requesterMunicipality ?? null),
    approver_ids: ids(r.approvers),
    neighbour_ids: ids(r.neighbourMunicipalities),
    neighbour_approved_ids: ids(r.neighbourApproved),
    approved_by_ids: ids(r.approvedBy),
    rejected_by_id: relationId(r.rejectedBy ?? null),
    municipality_consent: Boolean(r.municipalityConsent),
    municipality_approved: Boolean(r.municipalityApprovedBy),
    expires_at: r.expiresAt,
    unanswered: r.status === 'expired' && !r.escalatedAt && !r.decidedBy,
  }
}

/** Asks the event's other organizers to consent to deleting it — they get notified. */
export async function requestEventDeletion(eventId: string): Promise<void> {
  await post('/event-deletion-requests', { event: Number(eventId) })
}

export type EventDeletionDecision = 'approve' | 'reject' | 'remove-requester'

/** "approved" = everyone consented and the event is gone; "pending" = others still have to;
 * "requester-removed" = the event stays, without the requester. */
export async function decideEventDeletion(
  requestId: string,
  decision: EventDeletionDecision,
): Promise<{ status: 'pending' | 'approved' | 'rejected' | 'requester-removed' }> {
  return post(`/events/deletion-requests/${requestId}/decide`, { decision })
}

/** After a spolupořadatel refused, or nobody answered, the requester asks the obec to take them off the event. */
export async function escalateEventDeletion(requestId: string): Promise<void> {
  await post(`/events/deletion-requests/${requestId}/escalate`, {})
}

/** A spolupořadatel's organization leaves an event in a mikroregion on its own — nobody's consent. */
export async function leaveCoOrganizing(eventId: string): Promise<void> {
  await post(`/events/${eventId}/leave`, {})
}

/** The obec's admin stops the obec co-organizing the event — no one's consent needed, and for good. */
export async function leaveCoOrganizingAsObec(eventId: string): Promise<void> {
  await post(`/events/${eventId}/obec-leave`, {})
}

// --- The viewer's organizations ("Organizace") ----------------------------------------------

export type MyOrganizationRow = {
  id: string
  name: string
  type: AnyOrganizationType
  municipality_id: string
  municipality_name: string
  /** The viewer owns it and may rename it — the obec's own one carries the obec's name. */
  is_own: boolean
  avatar_url: string | null
  /** In the organization's own words — shown on its profile among the obec's organizers. */
  description: string | null
}

type PayloadOrganizationWithMunicipality = PayloadOrganization & {
  municipality: number | { id: number; name: string }
}

/** What the viewer organizes as: their own organization in each obec they organize in, and the
 * organization of every obec they administer. The obec ones first — for its admin, that's the main one. */
export async function getMyOrganizations(
  userId: string,
  administeredMunicipalityIds: string[] = [],
): Promise<MyOrganizationRow[]> {
  const params = new URLSearchParams({ 'where[or][0][owner][equals]': userId })
  if (administeredMunicipalityIds.length > 0) {
    params.set('where[or][1][and][0][type][equals]', MUNICIPALITY_ORGANIZATION_TYPE)
    administeredMunicipalityIds.forEach((id) => params.append('where[or][1][and][1][municipality][in][]', id))
  }
  const query = buildQuery({ sort: 'name', depth: 1, limit: 100 })
  const result = await get<PayloadListResponse<PayloadOrganizationWithMunicipality>>(`/organizations?${params}&${query}`)
  return result.docs
    .map((o) => ({
      id: String(o.id),
      name: o.name,
      type: o.type,
      municipality_id: relationId(o.municipality) ?? '',
      municipality_name: typeof o.municipality === 'object' ? o.municipality.name : '',
      is_own: relationId(o.owner) === userId,
      avatar_url: o.avatarUrl ?? null,
      description: o.description ?? null,
    }))
    .sort((a, b) => Number(b.type === MUNICIPALITY_ORGANIZATION_TYPE) - Number(a.type === MUNICIPALITY_ORGANIZATION_TYPE))
}

/** Every event the organization runs or co-organizes — any status or date, newest first. */
export async function getOrganizationEvents(organizationId: string): Promise<EventRow[]> {
  const params = new URLSearchParams({
    'where[or][0][organization][equals]': organizationId,
    'where[or][1][coOrganizations][in][]': organizationId,
  })
  const query = buildQuery({ sort: '-dateTime', depth: 1, limit: 500 })
  const result = await get<PayloadListResponse<PayloadEvent>>(`/events?${params}&${query}`)
  return result.docs.map(mapEvent)
}

export async function updateMyOrganization(
  id: string,
  input: { name: string; type: OrganizationType; description: string },
): Promise<void> {
  await patch(`/organizations/${id}`, input)
}

// --- "Organizátoři v mém městě" -------------------------------------------------------------

export type OrganizerProfileRow = {
  id: string
  name: string
  type: string
  description: string | null
  avatar_url: string | null
  owner_name: string | null
  /** The obec it organizes in — the asked-for one or another of its mikroregion. */
  municipality_id: string
  municipality_name: string
  since: string
  is_own: boolean
  stats: {
    eventCount: number
    coOrganizedCount: number
    people: number
    returning: number
    fillRate: number | null
  }
  next_event: { id: string; title: string; date_time: string } | null
  /** How to reach its owner — their account e-mail. */
  contact: { email: string | null }
}

/** Every organization organizing in the obec or its mikroregion, with the numbers of its Organizace page (no ratings). */
export async function getMunicipalityOrganizers(municipalityId: string): Promise<OrganizerProfileRow[]> {
  return (await get<{ docs: OrganizerProfileRow[] }>(`/municipalities/${municipalityId}/organizers`)).docs
}

/** Uploads a new photo/logo for the organization and puts it on it — every event it runs or
 * co-organizes shows it from then on. */
export async function setOrganizationAvatar(id: string, file: File, alt: string): Promise<void> {
  const uploaded = await uploadFile<{ id: number }>('media', file, { alt })
  await patch(`/organizations/${id}`, { avatar: uploaded.id })
}

export async function removeOrganizationAvatar(id: string): Promise<void> {
  await patch(`/organizations/${id}`, { avatar: null })
}

export type { OrganizationFeedbackSummary }

export async function getOrganizationFeedbackSummary(organizationId: string): Promise<OrganizationFeedbackSummary> {
  return get<OrganizationFeedbackSummary>(`/organizations/${organizationId}/feedback-summary`)
}

// --- Reviews and complaints about them --------------------------------------------------------

export type ReviewComplaintStatus = 'pending' | 'rejected' | null

/** One participant's feedback on the organization's event — without who wrote it. */
export type OrganizationReviewRow = {
  id: string
  event_id: string
  event_title: string
  event_date: string
  satisfaction: number
  felt_welcome: number | null
  comment: string | null
  created_at: string
  complaint_status: ReviewComplaintStatus
  can_complain: boolean
  /** A complaint about it is decided by the platform admin (the obec is a party), not the obec. */
  decided_by_platform: boolean
}

export async function getOrganizationReviews(organizationId: string): Promise<OrganizationReviewRow[]> {
  const result = await get<{ docs: OrganizationReviewRow[] }>(`/organizations/${organizationId}/reviews`)
  return result.docs
}

/** Reports a review to the obec the event belongs to — it decides whether to remove it. */
export async function reportReview(type: 'event-feedback' | 'volunteer-rating', reviewId: string, reason: string): Promise<void> {
  await post('/review-complaints', {
    reviewType: type,
    [type === 'event-feedback' ? 'eventFeedback' : 'volunteerRating']: Number(reviewId),
    reason: reason.trim(),
  })
}

// --- Invitations to co-organize ---------------------------------------------------------------

/** Invites an organization to co-organize the event — it joins once its owner (for the obec, one of
 * its admins) accepts. "approved" when the inviter answers for it themselves (the obec's admin
 * inviting the obec). */
export async function inviteCoOrganizer(eventId: string, organizationId: string): Promise<{ status: RequestStatus }> {
  const doc = await post<{ status: RequestStatus }>(
    '/co-organizing-requests',
    {
      event: Number(eventId),
      organization: Number(organizationId),
    },
    { idempotent: true },
  )
  return { status: doc.status }
}

type PayloadCoOrganizingInvitation = { organization: number | PayloadOrganization | null }

/** The organizations invited to co-organize this event that haven't answered yet (and still can). */
export async function getPendingCoOrganizers(eventId: string): Promise<OrganizationRef[]> {
  const where = buildWhereParams({
    event: { equals: eventId },
    status: { equals: 'pending' },
    expiresAt: { greater_than: new Date().toISOString() },
  })
  const result = await get<PayloadListResponse<PayloadCoOrganizingInvitation>>(
    `/co-organizing-requests?${where}&depth=1&limit=100`,
  )
  return result.docs.map((r) => mapOrganization(r.organization)).filter((o): o is OrganizationRef => Boolean(o))
}

// --- Consents / notification preferences ------------------------------------------------

/** The wording of the 15+ and marketing checkboxes; the terms have their own version (lib/legal). */
const CONSENT_VERSION = '1.0'

type PayloadConsent = { id: number; type: string; revokedAt?: string | null }

/** Whether the user currently has an active (non-revoked) marketing consent. */
// --- Deleting one's own account ---------------------------------------------------------

export type AccountDeletionBlockers = {
  /** The events ahead the signed-in user still runs or co-organizes — cancelled or left first. */
  blockingEvents: AccountDeletionBlockingEvent[]
  /** The obce they're the only admin of — another admin is appointed first. */
  soleAdminOf: AccountDeletionSoleAdminObec[]
}

/** What stands between the signed-in user and deleting their account (GET /api/account/delete). */
export async function getAccountDeletionBlockers(): Promise<AccountDeletionBlockers> {
  const result = await get<Partial<AccountDeletionBlockers>>('/account/delete')
  return { blockingEvents: result.blockingEvents ?? [], soleAdminOf: result.soleAdminOf ?? [] }
}

/** Deletes (anonymizes) the signed-in user's account and drops their session cookie. */
export async function deleteMyAccount(): Promise<void> {
  await post('/account/delete', { confirm: ACCOUNT_DELETION_CONFIRMATION })
}

export async function getMarketingConsent(userId: string): Promise<boolean> {
  const where = buildWhereParams({ user: { equals: userId }, type: { equals: 'marketing' } })
  const query = buildQuery({ sort: '-createdAt', limit: 1, depth: 0 })
  const result = await get<PayloadListResponse<PayloadConsent>>(`/consents?${where}&${query}`)
  const latest = result.docs[0]
  return Boolean(latest && !latest.revokedAt)
}

/** Whether the user has accepted the platform terms — the e-mail sign-up records it on registration
 * (/api/auth/register); a Google sign-up skips that form, so onboarding asks for it. */
export async function hasPlatformTermsConsent(userId: string): Promise<boolean> {
  const where = buildWhereParams({ user: { equals: userId }, type: { equals: 'platform_terms' } })
  const query = buildQuery({ sort: '-createdAt', limit: 1, depth: 0 })
  const result = await get<PayloadListResponse<PayloadConsent>>(`/consents?${where}&${query}`)
  const latest = result.docs[0]
  return Boolean(latest && !latest.revokedAt)
}

/** Whether the user has declared they are 15 or older — the e-mail sign-up records it on registration;
 * a Google sign-up (and an account from before the declaration existed) is asked in onboarding. */
export async function hasAgeDeclaration(userId: string): Promise<boolean> {
  const where = buildWhereParams({ user: { equals: userId }, type: { equals: 'age_15_plus' } })
  const query = buildQuery({ sort: '-createdAt', limit: 1, depth: 0 })
  const result = await get<PayloadListResponse<PayloadConsent>>(`/consents?${where}&${query}`)
  const latest = result.docs[0]
  return Boolean(latest && !latest.revokedAt)
}

/** Records the user's declaration "je mi alespoň 15 let". */
export async function declareAge15Plus(userId: string): Promise<void> {
  await post('/consents', {
    user: Number(userId),
    type: 'age_15_plus',
    version: CONSENT_VERSION,
    grantedAt: new Date().toISOString(),
  })
}

/** Records the user's acceptance of the platform terms (and, if they asked, marketing). */
export async function acceptPlatformTerms(userId: string, { marketing = false } = {}): Promise<void> {
  const grantedAt = new Date().toISOString()
  await post('/consents', { user: Number(userId), type: 'platform_terms', version: TERMS_VERSION, grantedAt })
  if (marketing) {
    await post('/consents', { user: Number(userId), type: 'marketing', version: CONSENT_VERSION, grantedAt })
  }
}

/** Grants a fresh marketing consent, or revokes the current active one. */
export async function setMarketingConsent(userId: string, enabled: boolean): Promise<void> {
  if (enabled) {
    await post('/consents', {
      user: Number(userId),
      type: 'marketing',
      version: CONSENT_VERSION,
      grantedAt: new Date().toISOString(),
    })
    return
  }
  const where = buildWhereParams({ user: { equals: userId }, type: { equals: 'marketing' } })
  const query = buildQuery({ sort: '-createdAt', limit: 1, depth: 0 })
  const result = await get<PayloadListResponse<PayloadConsent>>(`/consents?${where}&${query}`)
  const active = result.docs.find((c) => !c.revokedAt)
  if (active) {
    await patch(`/consents/${active.id}`, { revokedAt: new Date().toISOString() })
  }
}

// --- Notifications --------------------------------------------------------------------

export type NotificationRow = {
  id: string
  title: string
  message: string
  link: string | null
  read: boolean
  created_at: string
}

type PayloadNotification = {
  id: number
  title: string
  message: string
  link?: string | null
  readAt?: string | null
  createdAt: string
}

export async function getMyNotifications(userId: string): Promise<NotificationRow[]> {
  const where = buildWhereParams({ user: { equals: userId } })
  const query = buildQuery({ sort: '-createdAt', depth: 0, limit: 100 })
  const result = await get<PayloadListResponse<PayloadNotification>>(`/notifications?${where}&${query}`)
  return result.docs.map((n) => ({
    id: String(n.id),
    title: n.title,
    message: n.message,
    link: n.link || null,
    read: Boolean(n.readAt),
    created_at: n.createdAt,
  }))
}

export async function getUnreadNotificationCount(userId: string): Promise<number> {
  const where = buildWhereParams({ user: { equals: userId }, readAt: { exists: false } })
  const result = await get<PayloadListResponse<{ id: number }>>(`/notifications?${where}&depth=0&limit=1`)
  return result.totalDocs
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  await patch(`/notifications/${notificationId}`, { readAt: new Date().toISOString() })
}

/** Every unread one, not just the 100 the page lists — older ones would otherwise hold the badge
 * until the 90-day cleanup. Notifications' update access keeps this to the user's own. */
export async function markAllNotificationsRead(userId: string): Promise<void> {
  const where = buildWhereParams({ user: { equals: userId }, readAt: { exists: false } })
  await patch(`/notifications?${where}`, { readAt: new Date().toISOString() })
}
