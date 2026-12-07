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

// --- Volunteers offering help, and the ratings they earn ------------------------------------

export type VolunteerOffer = {
  id: string
  user_id: string
  full_name: string
  avatar_url: string | null
  message: string | null
  volunteer_focus: string[] | null
  rating: { average: number; count: number } | null
  created_at: string
}

export type PendingVolunteerInvitation = {
  id: string
  user_id: string
  full_name: string
  created_at: string
}

export type MyVolunteerRequest = {
  id: string
  /** "invitation": the organizer asked them; "application": they offered to help. */
  kind: 'invitation' | 'application'
  status: 'pending' | 'accepted' | 'declined' | 'withdrawn'
  message: string | null
}

/** A pending invitation or offer for this event, or the most recent declined offer. */
export async function loadMyVolunteerRequest(
  eventId: string,
  userId: string,
): Promise<MyVolunteerRequest | null> {
  const params = new URLSearchParams({
    'where[event][equals]': eventId,
    'where[volunteer][equals]': userId,
    sort: '-createdAt',
    depth: '0',
    limit: '10',
  })
  const result = await api.get<{
    docs: { id: number; kind?: 'invitation' | 'application'; status: MyVolunteerRequest['status']; message?: string | null }[]
  }>(`/volunteer-invitations?${params.toString()}`)
  const row =
    result.docs.find((item) => item.status === 'pending') ??
    result.docs.find((item) => item.kind === 'application' && item.status === 'declined')
  return row
    ? {
        id: String(row.id),
        kind: row.kind ?? 'invitation',
        status: row.status,
        message: row.message ?? null,
      }
    : null
}

/** A volunteer from the pool offers to help on an event that looks for volunteers. */
export async function offerVolunteerHelp(eventId: string, message: string): Promise<void> {
  await api.post('/volunteer-invitations', {
    kind: 'application',
    event: Number(eventId),
    message: message.trim() || undefined,
  })
}

/** Takes back an offer the organizer hasn't answered yet. */
export async function withdrawVolunteerOffer(applicationId: string): Promise<void> {
  await api.patch(`/volunteer-invitations/${applicationId}`, { status: 'withdrawn' })
}

type VolunteerCard = {
  volunteer: {
    full_name: string
    avatar_url: string | null
    volunteer_focus: string[] | null
    rating: { average: number; count: number } | null
  }
}

type RawVolunteerInvitation = {
  id: number
  volunteer: RawRelation
  message?: string | null
  createdAt: string
}

/** Pending offers to help on this event, with each volunteer's card from the pool. */
export async function loadVolunteerOffers(eventId: string): Promise<VolunteerOffer[]> {
  const params = new URLSearchParams({
    'where[event][equals]': eventId,
    'where[kind][equals]': 'application',
    'where[status][equals]': 'pending',
    sort: 'createdAt',
    depth: '0',
    limit: '100',
  })
  const result = await api.get<{ docs: RawVolunteerInvitation[] }>(
    `/volunteer-invitations?${params.toString()}`,
  )
  return Promise.all(
    result.docs.map(async (row) => {
      const userId = relationId(row.volunteer) ?? ''
      const card = await api
        .get<VolunteerCard>(`/volunteers/${encodeURIComponent(userId)}`)
        .catch(() => null)
      return {
        id: String(row.id),
        user_id: userId,
        full_name: card?.volunteer.full_name ?? 'Dobrovolník',
        avatar_url: mediaUrl(card?.volunteer.avatar_url ?? null),
        message: row.message ?? null,
        volunteer_focus: card?.volunteer.volunteer_focus ?? null,
        rating: card?.volunteer.rating ?? null,
        created_at: row.createdAt,
      }
    }),
  )
}

/** Invitations the event's creator sent that the volunteer hasn't answered yet — theirs to take back. */
export async function loadPendingVolunteerInvitations(
  eventId: string,
): Promise<PendingVolunteerInvitation[]> {
  const params = new URLSearchParams({
    'where[event][equals]': eventId,
    'where[kind][equals]': 'invitation',
    'where[status][equals]': 'pending',
    sort: 'createdAt',
    depth: '0',
    limit: '100',
  })
  const result = await api.get<{ docs: RawVolunteerInvitation[] }>(
    `/volunteer-invitations?${params.toString()}`,
  )
  const userIds = Array.from(
    new Set(result.docs.map((row) => relationId(row.volunteer)).filter((id): id is string => Boolean(id))),
  )
  if (userIds.length === 0) return result.docs.map((row) => ({
    id: String(row.id),
    user_id: '',
    full_name: 'Dobrovolník',
    created_at: row.createdAt,
  }))
  const profileParams = new URLSearchParams({ depth: '0', limit: '100' })
  userIds.forEach((id, index) => profileParams.append(`where[user][in][${index}]`, id))
  const profiles = await api.get<{ docs: { user: RawRelation; fullName: string }[] }>(
    `/profiles?${profileParams.toString()}`,
  )
  const nameByUser = new Map(
    profiles.docs.map((profile) => [relationId(profile.user) ?? '', profile.fullName]),
  )
  return result.docs.map((row) => {
    const userId = relationId(row.volunteer) ?? ''
    return {
      id: String(row.id),
      user_id: userId,
      full_name: nameByUser.get(userId) ?? 'Dobrovolník',
      created_at: row.createdAt,
    }
  })
}

/** Accepts or declines a volunteer's offer. An accepted offer puts them on the event. */
export async function decideVolunteerInvitation(
  invitationId: string,
  accept: boolean,
): Promise<void> {
  await api.patch(`/volunteer-invitations/${invitationId}`, {
    status: accept ? 'accepted' : 'declined',
  })
}

/** Takes back an invitation the volunteer hasn't answered. */
export async function withdrawVolunteerInvitation(invitationId: string): Promise<void> {
  await api.patch(`/volunteer-invitations/${invitationId}`, { status: 'withdrawn' })
}

export type VolunteerRating = {
  id: string
  registration_id: string
  rating: number
  comment: string | null
}

/** The ratings the organizer gave this event's volunteers, keyed by registration. */
export async function loadVolunteerRatings(eventId: string): Promise<Map<string, VolunteerRating>> {
  const params = new URLSearchParams({
    'where[event][equals]': eventId,
    depth: '0',
    limit: '200',
  })
  const result = await api.get<{
    docs: { id: number; registration: RawRelation; rating: number; comment?: string | null }[]
  }>(`/volunteer-ratings?${params.toString()}`)
  return new Map(
    result.docs.map((row) => {
      const registrationId = relationId(row.registration) ?? ''
      return [
        registrationId,
        {
          id: String(row.id),
          registration_id: registrationId,
          rating: row.rating,
          comment: row.comment ?? null,
        },
      ]
    }),
  )
}

/** Rates a volunteer who helped — given once, after confirmation. */
export async function rateVolunteer(
  registrationId: string,
  rating: number,
  comment: string,
): Promise<void> {
  await api.post('/volunteer-ratings', {
    registration: Number(registrationId),
    rating,
    comment: comment.trim() || undefined,
  })
}

// --- Registrations export ----------------------------------------------------------

export type ManageRegistrationCsvRow = {
  id: string
  full_name: string
  phone: string | null
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  role: 'participant' | 'volunteer'
  attendance_status: 'not_marked' | 'attended' | 'no_show' | 'excused'
  excuse_message: string | null
}

/** Renders the event's registrations as CSV (semicolon-separated, Czech locale). */
export function renderRegistrationsCsv(rows: ManageRegistration[]): string {
  const esc = (value: string | null | undefined) => {
    const text = value ?? ''
    if (/[",;\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`
    return text
  }
  const statusLabels: Record<string, string> = {
    pending: 'Čeká na schválení',
    approved: 'Schválen',
    rejected: 'Zamítnut',
    cancelled: 'Zrušeno',
  }
  const roleLabels: Record<string, string> = {
    participant: 'Účastník',
    volunteer: 'Dobrovolník',
  }
  const attendanceLabels: Record<string, string> = {
    not_marked: 'Neznačeno',
    attended: 'Přišel/a',
    no_show: 'Nedorazil/a',
    excused: 'Omluven/a',
  }

  const lines = [
    [
      'ID',
      'Jméno',
      'Telefon',
      'Stav',
      'Role',
      'Docházka',
      'Omluva',
    ].join(';'),
    ...rows.map((row) =>
      [
        esc(row.id),
        esc(row.full_name),
        esc(row.phone),
        statusLabels[row.status] ?? row.status,
        roleLabels[row.role] ?? row.role,
        attendanceLabels[row.attendance_status] ?? row.attendance_status,
        esc(row.excuse_message),
      ].join(';'),
    ),
  ]
  return lines.join('\n')
}

// --- SMS preview (zrušení akce) ---------------------------------------------------

export type SmsPreview = {
  sms: boolean
  wanted?: number
  texted?: number
  overage?: number
  remaining?: number
}

/** Kolik SMS by odeslání zrušení akce stálo a kolik jich bude doručeno — pro cancel dialog. */
export async function loadSmsPreview(eventId: string): Promise<SmsPreview> {
  return api.get<SmsPreview>(`/events/${eventId}/sms-preview`)
}
