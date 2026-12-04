import { api, mediaUrl } from '@/lib/api'
import { mapEvent, type RawEvent } from '@/lib/map'
import type { EventRow, OrganizationRef } from '@/types'

export type GeocodeResult = { lat: number; lng: number; label: string }

export type CoOrganizerCandidate = OrganizationRef & { avatar_url: string | null }

export type ManageRegistration = {
  id: string
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  role: 'participant' | 'volunteer'
  attendance_status: 'not_marked' | 'attended' | 'no_show' | 'excused'
  user_id: string
  full_name: string
  phone: string | null
  avatar_url: string | null
  excuse_message: string | null
}

type RawRelation = number | { id: number } | null

type RawRegistration = {
  id: number
  user: RawRelation
  status: ManageRegistration['status']
  role?: ManageRegistration['role'] | null
  attendanceStatus?: ManageRegistration['attendance_status'] | null
  excuseMessage?: string | null
}

type RawProfile = {
  user: RawRelation
  fullName: string
  phone?: string | null
  avatar?: { url?: string | null; sizes?: { avatar?: { url?: string | null } } } | number | null
}

const relationId = (value: RawRelation | undefined): string | null =>
  value == null ? null : String(typeof value === 'object' ? value.id : value)

const profileAvatar = (profile: RawProfile): string | null => {
  const avatar = profile.avatar
  if (!avatar || typeof avatar !== 'object') return null
  return mediaUrl(avatar.sizes?.avatar?.url ?? avatar.url ?? null)
}

/** Events this user runs or co-organizes. An obec admin also sees every event its obec runs or
 * co-organizes once the admin's obce are passed in. */
export async function loadOrganizedEvents(
  userId: string,
  administeredMunicipalityIds: string[] = [],
): Promise<EventRow[]> {
  const params = new URLSearchParams({
    'where[or][0][organizer][equals]': userId,
    'where[or][1][coOrganizers][contains]': userId,
    sort: '-dateTime',
    depth: '1',
    limit: '200',
  })

  if (administeredMunicipalityIds.length > 0) {
    const organizationParams = new URLSearchParams()
    administeredMunicipalityIds.forEach((id, index) =>
      organizationParams.append(`where[municipality][in][${index}]`, id),
    )
    organizationParams.set('where[type][equals]', 'municipality')
    organizationParams.set('depth', '0')
    organizationParams.set('limit', '100')
    const organizations = await api.get<{ docs: { id: number }[] }>(
      `/organizations?${organizationParams.toString()}`,
    )
    organizations.docs.forEach((organization, index) => {
      const base = 2 + index * 2
      params.append(`where[or][${base}][organization][equals]`, String(organization.id))
      params.append(`where[or][${base + 1}][coOrganizations][contains]`, String(organization.id))
    })
  }

  const result = await api.get<{ docs: RawEvent[] }>(`/events?${params.toString()}`)
  return result.docs.map(mapEvent)
}

/** The event as its organizer/admin sees it — drafts, organizer ids and `creatorForViewer`. */
export async function loadManageableEvent(eventId: string): Promise<EventRow | null> {
  try {
    const raw = await api.get<RawEvent>(`/events/${eventId}?depth=1`)
    return mapEvent(raw)
  } catch {
    return null
  }
}

export async function searchLocations(query: string): Promise<GeocodeResult[]> {
  const trimmed = query.trim()
  if (trimmed.length < 3) return []
  const result = await api.get<{ results: GeocodeResult[] }>(
    `/geocode?q=${encodeURIComponent(trimmed)}`,
    { auth: false },
  )
  return result.results ?? []
}

export async function loadCoOrganizerCandidates(
  municipalityId: string,
  eventId?: string,
): Promise<CoOrganizerCandidate[]> {
  const params = new URLSearchParams({ municipalityId })
  if (eventId) params.set('eventId', eventId)
  const result = await api.get<{ docs: CoOrganizerCandidate[] }>(
    `/events/co-organizer-candidates?${params.toString()}`,
  )
  return result.docs
}

export async function inviteCoOrganizer(
  eventId: string,
  organizationId: string,
): Promise<'pending' | 'approved'> {
  const result = await api.post<{ status: 'pending' | 'approved' }>('/co-organizing-requests', {
    event: Number(eventId),
    organization: Number(organizationId),
  })
  return result.status
}

export async function loadPendingCoOrganizers(eventId: string): Promise<OrganizationRef[]> {
  const result = await api.get<{
    docs: { organization: number | { id: number; name: string; type?: string; avatarUrl?: string | null } | null }[]
  }>(
    `/co-organizing-requests?where[event][equals]=${encodeURIComponent(eventId)}&where[status][equals]=pending&where[expiresAt][greater_than]=${encodeURIComponent(new Date().toISOString())}&depth=1&limit=100`,
  )
  return result.docs
    .map((row) => row.organization)
    .filter((organization): organization is { id: number; name: string; type?: string; avatarUrl?: string | null } =>
      Boolean(organization && typeof organization === 'object'),
    )
    .map((organization) => ({
      id: String(organization.id),
      name: organization.name,
      type: organization.type ?? 'community',
      logo_url: organization.avatarUrl ?? null,
    }))
}

/** Every registration for one event (any status), with the registrant's name and phone. */
export async function loadManageRegistrations(eventId: string): Promise<ManageRegistration[]> {
  const result = await api.get<{ docs: RawRegistration[] }>(
    `/registrations?where[event][equals]=${encodeURIComponent(eventId)}&depth=0&limit=500&sort=createdAt`,
  )

  const userIds = Array.from(
    new Set(
      result.docs
        .map((registration) => relationId(registration.user))
        .filter((id): id is string => Boolean(id)),
    ),
  )

  const profileByUser = new Map<string, RawProfile>()
  if (userIds.length > 0) {
    const params = new URLSearchParams({ depth: '1', limit: '500' })
    // URLSearchParams can't express Payload's array indexes by itself — append them raw.
    userIds.forEach((id, index) => params.append(`where[user][in][${index}]`, id))
    const profiles = await api.get<{ docs: RawProfile[] }>(`/profiles?${params.toString()}`)
    for (const profile of profiles.docs) {
      const userId = relationId(profile.user)
      if (userId) profileByUser.set(userId, profile)
    }
  }

  return result.docs.map((registration) => {
    const userId = relationId(registration.user) ?? ''
    const profile = profileByUser.get(userId)
    return {
      id: String(registration.id),
      status: registration.status,
      role: registration.role ?? 'participant',
      attendance_status: registration.attendanceStatus ?? 'not_marked',
      user_id: userId,
      full_name: profile?.fullName ?? 'Účastník',
      phone: profile?.phone ?? null,
      avatar_url: profile ? profileAvatar(profile) : null,
      excuse_message: registration.excuseMessage ?? null,
    }
  })
}

export async function sendEventMessage(eventId: string, message: string): Promise<number> {
  const result = await api.post<{ recipients: number }>(`/events/${eventId}/message`, { message })
  return result.recipients ?? 0
}
