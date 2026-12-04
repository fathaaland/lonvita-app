import { api, mediaUrl } from '@/lib/api'

/** The obec's admin (admin-obce) as the app needs it: the server-computed dashboard, the requests
 * waiting on its decision and the people it has let organize. The shapes mirror the web's
 * `admin-queries.ts` one for one, so the two surfaces read the same numbers. */

type RawRelation = number | { id: number } | null

const relationId = (value: RawRelation | undefined): string | null =>
  value == null ? null : String(typeof value === 'object' ? value.id : value)

export type AdminPeriod = '7' | '30' | '90' | 'all'
export type DashboardScope = 'all' | 'mine'

export const DASHBOARD_PERIODS: { value: AdminPeriod; label: string }[] = [
  { value: '7', label: '7 dní' },
  { value: '30', label: '30 dní' },
  { value: '90', label: '90 dní' },
  { value: 'all', label: 'Celé období' },
]

export const PERIOD_LABELS: Record<AdminPeriod, string> = {
  '7': 'posledních 7 dní',
  '30': 'posledních 30 dní',
  '90': 'posledních 90 dní',
  all: 'celé období',
}

export type AdminKpis = {
  eventsTotal: number
  eventsUpcoming: number
  eventsPast: number
  approvedRegs: number
  pendingRegs: number
  activeUsers30d: number
  newUsers30d: number
  activeOrganizers: number
  avgFillRate: number
  repeatParticipationRate: number
  avgEventsPerActive: number
}

export type AdminCategoryStat = {
  id: string
  name: string
  color: string
  icon: string
  events: number
  approved: number
  capacity: number
  fillRate: number
}

export type AdminOrganizerStat = {
  id: string
  name: string
  events: number
  approved: number
}

export type AdminEventStat = {
  id: string
  title: string
  date_time: string
  capacity: number
  approved: number
  fillRate: number
}

export type AdminPeriodOverview = {
  kpis: AdminKpis
  categories: AdminCategoryStat[]
  dayOfWeek: { day: string; events: number }[]
  organizers: AdminOrganizerStat[]
  topEvents: AdminEventStat[]
}

/** An event in the "Akce" tab — the dashboard's rows with the approved count and organizer's name. */
export type AdminEventRow = {
  id: string
  title: string
  date_time: string
  end_date_time: string | null
  capacity: number
  status: string
  category_ids: string[]
  organizer_id: string
  municipality_id: string | null
  is_volunteering: boolean
  deletion_needs_consent: boolean
  approved: number
  organizer_name: string | null
}

export type AdminReportMetrics = {
  periodLabel: string
  periodFrom: string
  periodTo: string
  current: {
    eventsCount: number
    participantsUnique: number
    approvedRegistrations: number
    avgFillRate: number
    activeOrganizers: number
    newOrganizers: number
    engagementRate50Plus: number
    retentionRate: number
  }
  previous: {
    eventsCount: number
    participantsUnique: number
    approvedRegistrations: number
    avgFillRate: number
    activeOrganizers: number
    newOrganizers: number
    engagementRate50Plus: number
    retentionRate: number
  }
  totalMembers50Plus: number
  datavita: {
    current: number | null
    previous: number | null
    delta90d: number
    participation: number
    organization: number
    trend: string
  }
}

export type MunicipalityDashboard = {
  municipalityName: string
  categories: { id: string; name: string; icon: string; color: string }[]
  events: AdminEventRow[]
  periods: Record<AdminPeriod, AdminPeriodOverview>
  series: { week: string; events: number; registrations: number }[]
  datavita: {
    series: { week: string; weekStart: string; score: number | null; events: number; activeUsers: number; fillRate: number }[]
    trend: { direction: string; delta: number } | null
  }
  ratings: Record<string, unknown>
  report: AdminReportMetrics
}

type RawDashboardEvent = {
  id: string | number
  title: string
  date_time: string
  end_date_time?: string | null
  capacity: number
  status?: string | null
  category_ids?: string[] | null
  organizer_id?: string | null
  municipality_id?: string | null
  is_volunteering?: boolean | null
  deletion_needs_consent?: boolean | null
  approved?: number | null
  organizer_name?: string | null
}

export async function loadMunicipalityDashboard(
  municipalityId: string,
  scope: DashboardScope,
): Promise<MunicipalityDashboard> {
  const data = await api.get<MunicipalityDashboard & { events: RawDashboardEvent[] }>(
    `/municipalities/${municipalityId}/dashboard?scope=${scope}`,
  )
  return {
    ...data,
    events: (data.events ?? []).map((event) => ({
      id: String(event.id),
      title: event.title,
      date_time: event.date_time,
      end_date_time: event.end_date_time ?? null,
      capacity: event.capacity,
      status: event.status ?? 'active',
      category_ids: event.category_ids ?? [],
      organizer_id: event.organizer_id ?? '',
      municipality_id: event.municipality_id ?? null,
      is_volunteering: Boolean(event.is_volunteering),
      deletion_needs_consent: Boolean(event.deletion_needs_consent),
      approved: event.approved ?? 0,
      organizer_name: event.organizer_name ?? null,
    })),
  }
}

/** Names for a set of accounts, read from their profiles — the request rows only carry user ids. */
async function namesByUserIds(userIds: string[]): Promise<Map<string, string>> {
  const ids = Array.from(new Set(userIds.filter(Boolean)))
  if (ids.length === 0) return new Map()
  const params = new URLSearchParams({ depth: '0', limit: String(Math.max(ids.length, 100)) })
  ids.forEach((id, index) => params.append(`where[user][in][${index}]`, id))
  const result = await api.get<{ docs: { user: RawRelation; fullName: string }[] }>(
    `/profiles?${params.toString()}`,
  )
  return new Map(
    result.docs.map((profile) => [relationId(profile.user) ?? '', profile.fullName]),
  )
}

// --- Requests: organizer roles -------------------------------------------------------------

export const ORGANIZER_ROLE_KIND = 'role'
export const VOLUNTEER_ACCESS_KIND = 'volunteer_access'
export type OrganizerRequestKind = typeof ORGANIZER_ROLE_KIND | typeof VOLUNTEER_ACCESS_KIND

export type OrganizerRequestRow = {
  id: string
  user_id: string
  full_name: string
  reason: string | null
  organization_name: string | null
  organization_type: string | null
  kind: OrganizerRequestKind
  volunteer_access_requested: boolean
  created_at: string
}

type RawOrganizerRequest = {
  id: number
  user: RawRelation
  reason?: string | null
  organizationName?: string | null
  organizationType?: string | null
  kind?: OrganizerRequestKind | null
  volunteerAccessRequested?: boolean | null
  createdAt: string
}

export async function loadOrganizerRequests(municipalityId: string): Promise<OrganizerRequestRow[]> {
  const params = new URLSearchParams({
    'where[municipality][equals]': municipalityId,
    'where[status][equals]': 'pending',
    sort: 'createdAt',
    depth: '0',
    limit: '200',
  })
  const result = await api.get<{ docs: RawOrganizerRequest[] }>(
    `/organizer-requests?${params.toString()}`,
  )
  const names = await namesByUserIds(
    result.docs.map((request) => relationId(request.user) ?? '').filter(Boolean),
  )
  return result.docs.map((request) => {
    const userId = relationId(request.user) ?? ''
    return {
      id: String(request.id),
      user_id: userId,
      full_name: names.get(userId) ?? 'Účastník',
      reason: request.reason ?? null,
      organization_name: request.organizationName ?? null,
      organization_type: request.organizationType ?? null,
      kind: request.kind ?? ORGANIZER_ROLE_KIND,
      volunteer_access_requested: Boolean(request.volunteerAccessRequested),
      created_at: request.createdAt,
    }
  })
}

/** Approving a role request may also open the obec's volunteer pool (`volunteerAccess`). */
export async function decideOrganizerRequest(
  requestId: string,
  approve: boolean,
  volunteerAccess = false,
): Promise<void> {
  await api.patch(`/organizer-requests/${requestId}`, {
    status: approve ? 'approved' : 'rejected',
    ...(approve && volunteerAccess ? { volunteerAccessGranted: true } : {}),
  })
}

// --- Requests: co-organizing ----------------------------------------------------------------

export type CoOrganizingRequestRow = {
  id: string
  event_id: string
  event_title: string
  organization_name: string
  requested_by_name: string
  created_at: string
  expires_at: string
}

type RawCoOrganizingRequest = {
  id: number
  event: RawRelation
  eventTitle: string
  organizationName: string
  requestedBy: RawRelation
  createdAt: string
  expiresAt: string
}

export async function loadCoOrganizingRequests(
  municipalityId: string,
): Promise<CoOrganizingRequestRow[]> {
  const params = new URLSearchParams({
    'where[municipality][equals]': municipalityId,
    'where[organizationOwner][exists]': 'false',
    'where[status][equals]': 'pending',
    'where[expiresAt][greater_than]': new Date().toISOString(),
    sort: 'createdAt',
    depth: '0',
    limit: '200',
  })
  const result = await api.get<{ docs: RawCoOrganizingRequest[] }>(
    `/co-organizing-requests?${params.toString()}`,
  )
  const names = await namesByUserIds(
    result.docs.map((request) => relationId(request.requestedBy) ?? '').filter(Boolean),
  )
  return result.docs.map((request) => ({
    id: String(request.id),
    event_id: relationId(request.event) ?? '',
    event_title: request.eventTitle,
    organization_name: request.organizationName,
    requested_by_name: names.get(relationId(request.requestedBy) ?? '') ?? 'Organizátor',
    created_at: request.createdAt,
    expires_at: request.expiresAt,
  }))
}

export async function decideCoOrganizingRequest(
  requestId: string,
  approve: boolean,
): Promise<void> {
  await api.patch(`/co-organizing-requests/${requestId}`, {
    status: approve ? 'approved' : 'rejected',
  })
}

// --- Requests: leaving an event without consent ---------------------------------------------

export type EscalatedDeletionRow = {
  id: string
  event_id: string
  event_title: string
  requested_by_name: string
  rejected_by_name: string
  requester_is_organizer: boolean
  escalated_at: string
  expires_at: string
}

type RawEscalatedDeletionRequest = {
  id: number
  event: number | { id: number; organizer: RawRelation } | null
  eventTitle: string
  requestedBy: RawRelation
  rejectedBy?: RawRelation
  escalatedAt: string
  expiresAt: string
}

export async function loadEscalatedDeletionRequests(
  municipalityId: string,
): Promise<EscalatedDeletionRow[]> {
  const params = new URLSearchParams({
    'where[municipality][equals]': municipalityId,
    'where[status][equals]': 'escalated',
    'where[expiresAt][greater_than]': new Date().toISOString(),
    sort: 'escalatedAt',
    depth: '1',
    limit: '200',
  })
  const result = await api.get<{ docs: RawEscalatedDeletionRequest[] }>(
    `/event-deletion-requests?${params.toString()}`,
  )
  const userIds = result.docs
    .flatMap((request) => [relationId(request.requestedBy), relationId(request.rejectedBy ?? null)])
    .filter((id): id is string => Boolean(id))
  const names = await namesByUserIds(userIds)
  return result.docs.map((request) => {
    const requesterId = relationId(request.requestedBy) ?? ''
    const event = request.event && typeof request.event === 'object' ? request.event : null
    return {
      id: String(request.id),
      event_id: relationId(request.event) ?? '',
      event_title: request.eventTitle,
      requested_by_name: names.get(requesterId) ?? 'Organizátor',
      rejected_by_name: names.get(relationId(request.rejectedBy ?? null) ?? '') ?? 'spolupořadatel',
      requester_is_organizer: Boolean(event && relationId(event.organizer) === requesterId),
      escalated_at: request.escalatedAt,
      expires_at: request.expiresAt,
    }
  })
}

/** `remove` takes the requester off the event without the others' consent. */
export async function decideEscalatedDeletionRequest(
  requestId: string,
  remove: boolean,
): Promise<void> {
  await api.post(`/events/deletion-requests/${requestId}/municipality-decide`, { remove })
}

// --- Requests: complaints about reviews ------------------------------------------------------

export type ReviewComplaintRow = {
  id: string
  review_type: 'event-feedback' | 'volunteer-rating'
  event_id: string | null
  event_title: string
  review: {
    rating: number
    comment: string | null
    author_name: string
    subject_name: string
    created_at: string
  } | null
  complainant_name: string
  reason: string
  created_at: string
}

export async function loadReviewComplaints(
  municipalityId: string,
): Promise<ReviewComplaintRow[]> {
  const result = await api.get<{ docs: ReviewComplaintRow[] }>(
    `/municipalities/${municipalityId}/review-complaints`,
  )
  return result.docs
}

/** Upholding removes the review; rejecting keeps it. */
export async function decideReviewComplaint(
  complaintId: string,
  uphold: boolean,
  note: string,
): Promise<void> {
  await api.post(`/review-complaints/${complaintId}/decide`, {
    uphold,
    note: note.trim() || undefined,
  })
}

// --- Organizers the obec has let run events --------------------------------------------------

export type OrganizerRoleRow = {
  id: string
  user_id: string
  full_name: string
  organization_id: string | null
  organization_name: string | null
  volunteer_access: boolean
}

type RawUserRole = {
  id: number
  user: RawRelation
  volunteerAccess?: boolean | null
}

export async function loadOrganizers(municipalityId: string): Promise<OrganizerRoleRow[]> {
  const params = new URLSearchParams({
    'where[municipality][equals]': municipalityId,
    'where[role][equals]': 'organizer',
    sort: 'createdAt',
    depth: '0',
    limit: '500',
  })
  const result = await api.get<{ docs: RawUserRole[] }>(`/user-roles?${params.toString()}`)
  const userIds = result.docs
    .map((role) => relationId(role.user) ?? '')
    .filter(Boolean)
  if (userIds.length === 0) return []

  const organizationParams = new URLSearchParams({
    'where[municipality][equals]': municipalityId,
    depth: '0',
    limit: '500',
  })
  userIds.forEach((id, index) => organizationParams.append(`where[owner][in][${index}]`, id))

  const [names, organizations] = await Promise.all([
    namesByUserIds(userIds),
    api
      .get<{ docs: { id: number; name: string; owner: RawRelation }[] }>(
        `/organizations?${organizationParams.toString()}`,
      )
      .catch(() => ({ docs: [] })),
  ])
  const organizationByOwner = new Map<string, { id: string; name: string }>()
  for (const organization of organizations.docs) {
    const owner = relationId(organization.owner)
    if (owner) organizationByOwner.set(owner, { id: String(organization.id), name: organization.name })
  }

  return result.docs.map((role) => {
    const userId = relationId(role.user) ?? ''
    const organization = organizationByOwner.get(userId) ?? null
    return {
      id: String(role.id),
      user_id: userId,
      full_name: names.get(userId) ?? 'Organizátor',
      organization_id: organization?.id ?? null,
      organization_name: organization?.name ?? null,
      volunteer_access: Boolean(role.volunteerAccess),
    }
  })
}

/** Opens or closes the obec's volunteer pool for one organizer. */
export async function setOrganizerVolunteerAccess(
  userRoleId: string,
  volunteerAccess: boolean,
): Promise<void> {
  await api.post(`/user-roles/${userRoleId}/volunteer-access`, { volunteerAccess })
}

export type RunningOrganizerEvent = {
  id: string
  title: string
  date_time: string
  organizes: 'runs' | 'co-organizes'
}

/** While an organizer still runs events in the obec, their role can't be revoked. */
export async function loadRunningEventsOfOrganizer(
  userRoleId: string,
): Promise<RunningOrganizerEvent[]> {
  const result = await api.get<{ events: RunningOrganizerEvent[] }>(
    `/user-roles/${userRoleId}/running-events`,
  )
  return result.events
}

export async function revokeOrganizerRole(userRoleId: string): Promise<void> {
  await api.del(`/user-roles/${userRoleId}`)
}

// --- The volunteer pool ------------------------------------------------------------------------

export type VolunteerPoolRow = {
  id: string
  user_id: string
  full_name: string
  avatar_url: string | null
  /** Where they help — the obec that puts them on the volunteer map. */
  location: { id: string; name: string } | null
  /** Only the channels the volunteer allowed — null otherwise. */
  phone: string | null
  email: string | null
  volunteer_focus: string[] | null
  volunteer_note: string | null
  volunteer_since: string | null
  rating: { average: number; count: number } | null
  /** The viewer may take them off the pool (a platform admin, or an admin of the obec they help in). */
  can_remove: boolean
}

/** The pool as `/admin/volunteers` lists it — everyone who organizes somewhere, or 403 → empty. */
export async function loadVolunteerPool(): Promise<VolunteerPoolRow[]> {
  const result = await api
    .get<{ docs: VolunteerPoolRow[] }>('/admin/volunteers')
    .catch(() => ({ docs: [] as VolunteerPoolRow[] }))
  return (result.docs ?? []).map((row) => ({
    ...row,
    avatar_url: mediaUrl(row.avatar_url),
    volunteer_focus: row.volunteer_focus ?? null,
    rating: row.rating ?? null,
  }))
}

/** Joining is only ever the volunteer's own — this endpoint only ever removes. */
export async function removeVolunteerFromPool(userId: string): Promise<void> {
  await api.post('/admin/volunteers', { userId: Number(userId), isVolunteer: false })
}

// --- Invitations into the volunteer pool (PoolInvitations) -------------------------------------

export type PoolInvitationStatus = 'pending' | 'accepted' | 'declined' | 'withdrawn'

export type PoolInvitationRow = {
  id: string
  user_id: string
  full_name: string
  status: PoolInvitationStatus
  created_at: string
}

export type PoolInvitationData = {
  candidates: { user_id: string; full_name: string }[]
  invitations: PoolInvitationRow[]
}

/** Residents matching `q` who could be invited, and the obec's recent invitations. */
export async function loadPoolInvitations(
  municipalityId: string,
  q = '',
): Promise<PoolInvitationData> {
  const params = new URLSearchParams({ municipality: municipalityId, q })
  return api.get<PoolInvitationData>(`/admin/pool-invitations?${params.toString()}`)
}

export async function inviteIntoPool(
  userId: string,
  municipalityId: string,
  message: string,
): Promise<void> {
  await api.post('/pool-invitations', {
    user: Number(userId),
    municipality: Number(municipalityId),
    message: message.trim() || null,
  })
}

export async function withdrawPoolInvitation(id: string): Promise<void> {
  await api.patch(`/pool-invitations/${id}`, { status: 'withdrawn' })
}

// --- Inviting a pool volunteer to an event -----------------------------------------------------

export type InvitableEvent = {
  id: string
  title: string
  date_time: string
  end_date_time: string | null
  municipality_id: string | null
  creator_for_viewer: boolean
  status: string
}

type RawInvitableEvent = {
  id: number
  title: string
  dateTime: string
  endDateTime?: string | null
  municipality?: RawRelation
  creatorForViewer?: boolean | null
  status?: string | null
}

/** The events the viewer founded (their own, or the administered obec's) — volunteers are the
 * event creator's to invite, not a spolupořadatel's or the obec's. */
export async function loadInvitableEvents(
  userId: string,
  administeredMunicipalityIds: string[],
): Promise<InvitableEvent[]> {
  const params = new URLSearchParams({
    'where[or][0][organizer][equals]': userId,
    'where[or][1][coOrganizers][contains]': userId,
    sort: 'dateTime',
    depth: '0',
    limit: '200',
  })
  if (administeredMunicipalityIds.length > 0) {
    const organizationParams = new URLSearchParams({
      'where[type][equals]': 'municipality',
      depth: '0',
      limit: '100',
    })
    administeredMunicipalityIds.forEach((id, index) =>
      organizationParams.append(`where[municipality][in][${index}]`, id),
    )
    const organizations = await api
      .get<{ docs: { id: number }[] }>(`/organizations?${organizationParams.toString()}`)
      .catch(() => ({ docs: [] }))
    for (const organization of organizations.docs) {
      params.append('where[or][2][organization][in][]', String(organization.id))
      params.append('where[or][3][coOrganizations][in][]', String(organization.id))
    }
  }
  const result = await api.get<{ docs: RawInvitableEvent[] }>(`/events?${params.toString()}`)
  return result.docs.map((event) => ({
    id: String(event.id),
    title: event.title,
    date_time: event.dateTime,
    end_date_time: event.endDateTime ?? null,
    municipality_id: relationId(event.municipality),
    creator_for_viewer: Boolean(event.creatorForViewer),
    status: event.status ?? 'active',
  }))
}

const inQuery = (key: string, values: string[]): string => {
  const params = new URLSearchParams()
  values.forEach((value, index) => params.append(`where[${key}][in][${index}]`, value))
  return params.toString()
}

/** Which of these events the volunteer already has a pending invitation or offer to help for — so
 * "Pozvat" doesn't offer them twice. */
export async function loadPendingInvitationEventIds(
  volunteerId: string,
  eventIds: string[],
): Promise<Set<string>> {
  if (eventIds.length === 0) return new Set()
  const params = new URLSearchParams(inQuery('event', eventIds))
  params.set('where[volunteer][equals]', volunteerId)
  params.set('where[status][equals]', 'pending')
  params.set('depth', '0')
  params.set('limit', '200')
  const result = await api.get<{ docs: { event: RawRelation }[] }>(
    `/volunteer-invitations?${params.toString()}`,
  )
  return new Set(result.docs.map((row) => relationId(row.event)).filter((id): id is string => Boolean(id)))
}

/** The events of these the volunteer is already on (as a participant or volunteer). */
export async function loadEventIdsUserIsOn(
  userId: string,
  eventIds: string[],
): Promise<Set<string>> {
  if (eventIds.length === 0) return new Set()
  const params = new URLSearchParams(inQuery('event', eventIds))
  params.set('where[user][equals]', userId)
  params.set('where[status][in][0]', 'pending')
  params.set('where[status][in][1]', 'approved')
  params.set('depth', '0')
  params.set('limit', '200')
  const result = await api.get<{ docs: { event: RawRelation }[] }>(
    `/registrations?${params.toString()}`,
  )
  return new Set(result.docs.map((row) => relationId(row.event)).filter((id): id is string => Boolean(id)))
}

/** Asks one volunteer from the pool to help on one of the viewer's events. */
export async function inviteVolunteerToEvent(
  eventId: string,
  volunteerId: string,
  message: string,
): Promise<void> {
  await api.post('/volunteer-invitations', {
    event: Number(eventId),
    volunteer: Number(volunteerId),
    message: message.trim() || undefined,
  })
}

// --- Events table ---------------------------------------------------------------------------

/** Cancels an event (soft-delete) — the dashboard's events row still has the server-side
 * cancellation hook behind it, so registrants are told. */
export async function cancelMunicipalityEvent(eventId: string): Promise<void> {
  await api.patch(`/events/${eventId}`, {
    deletedAt: new Date().toISOString(),
    status: 'cancelled',
  })
}

/** The event's creator takes the "Dobrovolnictví" flag off — the obec can't. */
export async function removeVolunteeringFlag(eventId: string): Promise<void> {
  await api.post(`/events/${eventId}/volunteering`, { isVolunteering: false })
}

// --- Municipalities ---------------------------------------------------------------------------

export type MunicipalityOption = { id: string; name: string; rules_for_creation: string }

export async function loadMunicipalityOptions(ids: string[]): Promise<MunicipalityOption[]> {
  if (ids.length === 0) return []
  const params = new URLSearchParams({ sort: 'name', limit: '200', depth: '0' })
  ids.forEach((id, index) => params.append(`where[id][in][${index}]`, id))
  const result = await api.get<{
    docs: { id: number; name: string; rulesForCreation?: string | null }[]
  }>(`/municipalities?${params.toString()}`)
  return result.docs
    .map((municipality) => ({
      id: String(municipality.id),
      name: municipality.name,
      rules_for_creation: municipality.rulesForCreation ?? 'approved_organizers',
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'cs'))
}

export type MunicipalityDetail = {
  id: string
  name: string
  rules_for_creation: string
}

export async function loadMunicipalityDetail(municipalityId: string): Promise<MunicipalityDetail> {
  const municipality = await api.get<{
    id: number
    name: string
    rulesForCreation?: string | null
  }>(`/municipalities/${municipalityId}?depth=0`)
  return {
    id: String(municipality.id),
    name: municipality.name,
    rules_for_creation: municipality.rulesForCreation ?? 'approved_organizers',
  }
}

/** "municipality_only" — only the obec founds events; "approved_organizers" — it approves each role. */
export async function setRulesForCreation(
  municipalityId: string,
  rules: string,
): Promise<void> {
  await api.patch(`/municipalities/${municipalityId}`, { rulesForCreation: rules })
}

// --- Packages the obec has on ----------------------------------------------------------------

export type MunicipalityServices = {
  billingStatus: 'active' | 'suspended' | 'read_only' | 'terminated'
  billingNextStepAt: string | null
  licence: {
    periodStart: string
    periodEnd: string
    paidUntil: string | null
    lapsed: boolean
    population: number | null
    activeUsers: number
    includedUsers: number | null
    tier: number | null
    growthSteps: number
    tierRange: string | null
    inTrial: boolean
    trialEndsAt: string | null
  }
  sms: {
    enabled: boolean
    package: 's' | 'm' | 'l'
    quota: number
    hardLimit: number
    usedParts: number
    overageParts: number
  }
  scraping: {
    enabled: boolean
    package: 's' | 'm' | 'l'
    maxSources: number
    enabledSources: number
    totalSources: number
    slotDay: number
    slotHour: number
    frequency: 'weekly' | 'twice_weekly'
    freeThisYear: boolean
  }
}

/** The obec's packages and how much of them it has used (GET /municipalities/:id/services). The
 * obec's own view carries no prices — only the platform sees what it pays. */
export async function loadMunicipalityServices(
  municipalityId: string,
): Promise<MunicipalityServices> {
  return api.get<MunicipalityServices>(`/municipalities/${municipalityId}/services`)
}
