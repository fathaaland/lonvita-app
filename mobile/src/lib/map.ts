import type { EventRow, MyRegistration, NotificationRow } from '@/types'

/** Payload returns camelCase wire docs. Keeping the mapping in one place means a field rename on
 * the server surfaces as a type error here rather than as a blank card on a phone. */

type RawMedia = { id: number; url?: string | null } | number | null
type RawRelation = { id: number } | number | null
type RawOrganization = {
  id: number
  name: string
  type?: string
  avatarUrl?: string | null
  owner?: RawRelation
  municipality?: RawRelation
} | number | null

export type RawEvent = {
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
  registrationApprovalMode?: 'auto' | 'manual' | null
  image?: RawMedia
  imagePositionX?: number | null
  imagePositionY?: number | null
  categories?: (number | { id: number })[] | null
  municipality?: number | { id: number } | null
  status?: EventRow['status']
  isDraft?: boolean | null
  isPaid?: boolean | null
  priceCents?: number | null
  isVolunteering?: boolean | null
  creatorForViewer?: boolean | null
  deletionNeedsConsent?: boolean | null
  volunteeringLocked?: boolean | null
  organizer?: RawRelation
  coOrganizers?: RawRelation[] | null
  organization?: RawOrganization
  coOrganizations?: RawOrganization[] | null
}

const relationId = (value: number | { id: number } | null | undefined): string | undefined =>
  value == null ? undefined : String(typeof value === 'object' ? value.id : value)

const mapOrganization = (value: RawOrganization): EventRow['organization'] =>
  value && typeof value === 'object'
    ? {
        id: String(value.id),
        name: value.name,
        type: value.type ?? 'community',
        logo_url: value.avatarUrl ?? null,
        owner_id: relationId(value.owner) ?? null,
        municipality_id: relationId(value.municipality) ?? null,
      }
    : null

export function mapEvent(event: RawEvent): EventRow {
  const image = event.image && typeof event.image === 'object' ? event.image.url ?? null : null
  return {
    id: String(event.id),
    title: event.title,
    description: event.description ?? null,
    date_time: event.dateTime,
    end_date_time: event.endDateTime ?? null,
    location_text: event.locationText,
    lat: event.lat ?? null,
    lng: event.lng ?? null,
    accessibility_tags: event.accessibilityTags ?? [],
    capacity: event.capacity,
    registration_approval_mode: event.registrationApprovalMode ?? 'manual',
    image_url: image,
    image_position: { x: event.imagePositionX ?? 50, y: event.imagePositionY ?? 50 },
    category_ids: (event.categories ?? []).map(relationId).filter((id): id is string => Boolean(id)),
    municipality_id: relationId(event.municipality),
    status: event.status,
    is_draft: Boolean(event.isDraft),
    is_paid: Boolean(event.isPaid),
    price_cents: event.priceCents ?? null,
    is_volunteering: Boolean(event.isVolunteering),
    creator_for_viewer: Boolean(event.creatorForViewer),
    organizer_id: relationId(event.organizer),
    co_organizer_ids: (event.coOrganizers ?? [])
      .map(relationId)
      .filter((id): id is string => Boolean(id)),
    deletion_needs_consent: Boolean(event.deletionNeedsConsent),
    volunteering_locked: Boolean(event.volunteeringLocked),
    organization: event.organization ? mapOrganization(event.organization) : null,
    co_organizations: (event.coOrganizations ?? [])
      .map(mapOrganization)
      .filter((organization): organization is NonNullable<typeof organization> => Boolean(organization)),
  }
}

export type RawRegistrationWithEvent = {
  id: number
  status: MyRegistration['status']
  attendanceStatus?: MyRegistration['attendance_status'] | null
  role?: MyRegistration['role'] | null
  event?: RawEvent | number | null
}

export function mapMyRegistration(row: RawRegistrationWithEvent): MyRegistration {
  return {
    id: String(row.id),
    status: row.status,
    attendance_status: row.attendanceStatus ?? 'not_marked',
    role: row.role ?? 'participant',
    events: row.event && typeof row.event === 'object' ? mapEvent(row.event) : null,
  }
}

type RawNotification = {
  id: number
  title: string
  message: string
  link?: string | null
  readAt?: string | null
  createdAt: string
}

export function mapNotification(row: RawNotification): NotificationRow {
  return {
    id: String(row.id),
    title: row.title,
    message: row.message,
    link: row.link ?? null,
    read: Boolean(row.readAt),
    created_at: row.createdAt,
  }
}
