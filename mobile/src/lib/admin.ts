import { ApiError, API_ORIGIN, api, authHeaders, mediaUrl } from '@/lib/api'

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
export async function namesByUserIds(userIds: string[]): Promise<Map<string, string>> {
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
  /** Which obec the complaint belongs to — the platform queue (and the obec's own) say so. */
  municipality_id?: string | null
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

// --- Importing events from the obec's websites ------------------------------------------------

export const IMPORT_LIMITS = {
  textMaxChars: 50_000,
  fileMaxBytes: 4 * 1024 * 1024,
  runStaleMinutes: 15,
  failuresBeforePause: 7,
} as const

export const IMPORT_WARNINGS: Record<string, string> = {
  location_missing: 'Místo konání chybí — doplňte ho na mapě.',
  location_not_found: 'Místo se nepodařilo najít na mapě — doplňte ho.',
  outside_radius: 'Nalezené místo leží mimo okruh obce — zkontrolujte ho.',
  time_missing: 'Zdroj neuvádí čas začátku — doplňte ho.',
  no_category: 'Nepodařilo se určit kategorii — vyberte ji.',
  possible_duplicate: 'V Lonvitě už je podobná akce ve stejný den.',
  cancelled_at_source: 'Zdroj akci uvádí jako zrušenou.',
  missing_at_source: 'Akce ze zdroje zmizela — zkontrolujte, jestli se koná.',
}

export const isReadyToApprove = (warnings: readonly string[] | null | undefined): boolean =>
  (warnings ?? []).length === 0

export const SYNC_NOTICES: Record<string, string> = {
  changed: 'Na webu se akce změnila, ale v Lonvitě jste ji mezitím upravili — rozhodněte, co platí.',
  not_applied: 'Na webu se akce změnila a změnu se nepodařilo převzít — zkontrolujte ji.',
  cancelled_at_source: 'Web akci uvádí jako zrušenou. Zrušit ji v Lonvitě musíte sami.',
  missing_at_source: 'Akce z webu zmizela — zkontrolujte, jestli se koná.',
}

export const SYNC_FIELD_LABELS: Record<string, string> = {
  title: 'název',
  start: 'začátek',
  end: 'konec',
  place: 'místo',
}

export type ImportSourceRow = {
  id: string
  url: string
  label: string
  enabled: boolean
  format: string | null
  last_run_at: string | null
  last_success_at: string | null
  last_error: string | null
  /** 'robots_disallowed' offers the waiver. */
  last_error_code: string | null
  last_found_count: number | null
  consecutive_failures: number
  ignore_robots: boolean
  ignore_robots_at: string | null
  queued_at: string | null
  running_since: string | null
}

type RawImportSource = {
  id: number
  url: string
  label?: string | null
  enabled?: boolean | null
  format?: string | null
  lastRunAt?: string | null
  lastSuccessAt?: string | null
  lastError?: string | null
  lastErrorCode?: string | null
  lastFoundCount?: number | null
  consecutiveFailures?: number | null
  ignoreRobots?: boolean | null
  ignoreRobotsAt?: string | null
  queuedAt?: string | null
  runningSince?: string | null
}

const mapImportSource = (source: RawImportSource): ImportSourceRow => ({
  id: String(source.id),
  url: source.url,
  label: source.label || source.url,
  enabled: source.enabled !== false,
  format: source.format ?? null,
  last_run_at: source.lastRunAt ?? null,
  last_success_at: source.lastSuccessAt ?? null,
  last_error: source.lastError ?? null,
  last_error_code: source.lastErrorCode ?? null,
  last_found_count: source.lastFoundCount ?? null,
  consecutive_failures: source.consecutiveFailures ?? 0,
  ignore_robots: Boolean(source.ignoreRobots),
  ignore_robots_at: source.ignoreRobotsAt ?? null,
  queued_at: source.queuedAt ?? null,
  running_since: source.runningSince ?? null,
})

const isFresh = (iso: string | null, now: number) =>
  Boolean(iso) && now - new Date(iso as string).getTime() < IMPORT_LIMITS.runStaleMinutes * 60_000

/** What the source is up to: being read, waiting for the worker, or neither. */
export function importSourceActivity(
  source: ImportSourceRow,
  now = Date.now(),
): 'running' | 'queued' | null {
  if (!source.enabled) return null
  if (isFresh(source.running_since, now)) return 'running'
  const queuedAfterLastRun =
    source.queued_at &&
    (!source.last_run_at || new Date(source.queued_at) > new Date(source.last_run_at))
  return queuedAfterLastRun && isFresh(source.queued_at, now) ? 'queued' : null
}

export async function loadImportSources(municipalityId: string): Promise<ImportSourceRow[]> {
  const params = new URLSearchParams({
    'where[municipality][equals]': municipalityId,
    'where[organization][exists]': 'false',
    depth: '0',
    limit: '50',
    sort: 'createdAt',
  })
  const result = await api.get<{ docs: RawImportSource[] }>(`/event-sources?${params.toString()}`)
  return result.docs.map(mapImportSource)
}

/** The form asks first: the web is theirs, or its operator lets them take events from it. */
export async function addImportSource(municipalityId: string, url: string): Promise<void> {
  await api.post('/event-sources', {
    municipality: Number(municipalityId),
    url,
    ownerConsent: true,
  })
}

export async function setImportSourceEnabled(sourceId: string, enabled: boolean): Promise<void> {
  await api.patch(`/event-sources/${sourceId}`, { enabled })
}

export async function setImportSourceIgnoreRobots(
  sourceId: string,
  ignoreRobots: boolean,
): Promise<void> {
  await api.patch(`/event-sources/${sourceId}`, { ignoreRobots })
}

export async function deleteImportSource(sourceId: string): Promise<void> {
  await api.del(`/event-sources/${sourceId}`)
}

export async function runImportSource(sourceId: string): Promise<void> {
  await api.post(`/import/sources/${sourceId}/run`)
}

export type ImportOverviewMunicipality = {
  id: string
  name: string
  /** What its AI calls cost us this month (USD) — internal, never billed. */
  spent_usd: number
  pending_candidates: number
  sources: ImportSourceRow[]
}

export type ImportOverview = {
  ai_enabled: boolean
  municipalities: ImportOverviewMunicipality[]
}

/** The platform's import tab: the AI switch and per obec its sources, cost and pending events. */
export async function loadImportOverview(): Promise<ImportOverview> {
  const result = await api.get<{
    aiEnabled: boolean
    municipalities: {
      id: number
      name: string
      spentUsd: number
      pendingCandidates: number
      sources: RawImportSource[]
    }[]
  }>('/admin/import-overview')
  return {
    ai_enabled: result.aiEnabled,
    municipalities: result.municipalities.map((municipality) => ({
      id: String(municipality.id),
      name: municipality.name,
      spent_usd: municipality.spentUsd,
      pending_candidates: municipality.pendingCandidates,
      sources: municipality.sources.map(mapImportSource),
    })),
  }
}

/** Every AI read on the platform on or off (ImportSettings). */
export async function setImportAiEnabled(aiEnabled: boolean): Promise<void> {
  await api.post('/globals/import-settings', { aiEnabled })
}

export type ImportCandidateRow = {
  id: string
  title: string
  description: string | null
  starts_at: string
  time_known: boolean
  ends_at: string | null
  lat: number | null
  lng: number | null
  location_text: string | null
  detail_url: string | null
  category_ids: string[]
  is_paid: boolean
  price_czk: number | null
  warnings: string[]
  origin: 'source' | 'text' | 'file'
  origin_label: string | null
  duplicate_of: string | null
  municipality_id: string
  /** Found for an organizer: taken over as their organization, not as the obec. */
  organization_id: string | null
}

type RawImportCandidate = {
  id: number
  title: string
  description?: string | null
  startsAt: string
  timeKnown?: boolean | null
  endsAt?: string | null
  lat?: number | null
  lng?: number | null
  locationText?: string | null
  detailUrl?: string | null
  categories?: (number | { id: number })[] | null
  isPaid?: boolean | null
  priceCzk?: number | null
  warnings?: unknown
  origin: ImportCandidateRow['origin']
  originLabel?: string | null
  duplicateOf?: RawRelation
  municipality?: RawRelation
  organization?: RawRelation
}

const mapImportCandidate = (candidate: RawImportCandidate): ImportCandidateRow => ({
  id: String(candidate.id),
  title: candidate.title,
  description: candidate.description ?? null,
  starts_at: candidate.startsAt,
  time_known: candidate.timeKnown !== false,
  ends_at: candidate.endsAt ?? null,
  lat: candidate.lat ?? null,
  lng: candidate.lng ?? null,
  location_text: candidate.locationText ?? null,
  detail_url: candidate.detailUrl ?? null,
  category_ids: (candidate.categories ?? [])
    .map(relationId)
    .filter((id): id is string => Boolean(id)),
  is_paid: Boolean(candidate.isPaid),
  price_czk: candidate.priceCzk ?? null,
  warnings: Array.isArray(candidate.warnings) ? (candidate.warnings as string[]) : [],
  origin: candidate.origin,
  origin_label: candidate.originLabel ?? null,
  duplicate_of: relationId(candidate.duplicateOf),
  municipality_id: relationId(candidate.municipality) ?? '',
  organization_id: relationId(candidate.organization),
})

/** The obec's candidates still waiting for a decision whose start is ahead, soonest first. */
export async function loadPendingImportCandidates(
  municipalityId: string,
): Promise<ImportCandidateRow[]> {
  const params = new URLSearchParams({
    'where[municipality][equals]': municipalityId,
    'where[organization][exists]': 'false',
    'where[status][equals]': 'pending',
    'where[startsAt][greater_than]': new Date().toISOString(),
    depth: '0',
    limit: '300',
    sort: 'startsAt',
  })
  const result = await api.get<{ docs: RawImportCandidate[] }>(
    `/event-import-candidates?${params.toString()}`,
  )
  return result.docs.map(mapImportCandidate)
}

export async function approveImportCandidate(id: string): Promise<string> {
  const result = await api.post<{ eventId: number }>(`/import/candidates/${id}/approve`, {})
  return String(result.eventId)
}

/** The form's values when the admin edits the event before taking it over. */
export type ImportApprovalEdits = {
  title: string
  description: string
  dateTime: string
  endDateTime: string | null
  locationText: string
  lat: number
  lng: number
  categoryIds: number[]
  capacity: number
  registrationApprovalMode: 'auto' | 'manual'
  accessibilityTags: string[]
  imageId: string | null
  imagePositionX: number
  imagePositionY: number
  isVolunteering: boolean
  isPaid: boolean
  priceCents: number | null
}

/** Take over one imported event, optionally edited first. Returns the new event's id. */
export async function approveImportCandidateWithEdits(
  id: string,
  edits: ImportApprovalEdits,
): Promise<string> {
  const result = await api.post<{ eventId: number }>(
    `/import/candidates/${id}/approve`,
    {
      title: edits.title,
      description: edits.description,
      dateTime: edits.dateTime,
      endDateTime: edits.endDateTime,
      locationText: edits.locationText,
      lat: edits.lat,
      lng: edits.lng,
      categoryIds: edits.categoryIds,
      capacity: edits.capacity,
      registrationApprovalMode: edits.registrationApprovalMode,
      accessibilityTags: edits.accessibilityTags,
      imageId: edits.imageId ? Number(edits.imageId) : null,
      imagePositionX: edits.imagePositionX,
      imagePositionY: edits.imagePositionY,
      isVolunteering: edits.isVolunteering,
      isPaid: edits.isPaid,
      priceCents: edits.priceCents,
    },
  )
  return String(result.eventId)
}

/** Load one import candidate, including its lat/lng and municipality — for editing before takeover. */
export async function getImportCandidate(id: string): Promise<ImportCandidateRow | null> {
  try {
    return await api.get<ImportCandidateRow>(`/event-import-candidates/${id}?depth=0`)
  } catch (cause) {
    const status = (cause as { status?: number }).status
    if (status === 404) return null
    throw cause
  }
}

export async function approveImportCandidates(
  ids: string[],
): Promise<{ id: string; eventId?: string; error?: string }[]> {
  const result = await api.post<{
    results: { id: number; eventId?: number; error?: string }[]
  }>('/import/candidates/approve', { ids: ids.map(Number) })
  return result.results.map((row) => ({
    id: String(row.id),
    eventId: row.eventId ? String(row.eventId) : undefined,
    error: row.error,
  }))
}

export async function rejectImportCandidate(id: string): Promise<void> {
  await api.post(`/import/candidates/${id}/reject`)
}

export type ImportSyncRow = {
  id: string
  event_id: string | null
  title: string
  starts_at: string
  time_known: boolean
  location_text: string | null
  detail_url: string | null
  origin_label: string | null
  notices: { code: string; fields?: string[] }[]
  noticed_at: string | null
}

type RawImportSync = {
  id: number
  event?: RawRelation
  title: string
  startsAt: string
  timeKnown?: boolean | null
  locationText?: string | null
  detailUrl?: string | null
  originLabel?: string | null
  syncNotices?: unknown
  noticedAt?: string | null
}

/** A taken-over event its source changed in a way the import left to the owner. */
export async function loadImportSyncNotices(municipalityId: string): Promise<ImportSyncRow[]> {
  const params = new URLSearchParams({
    'where[municipality][equals]': municipalityId,
    'where[organization][exists]': 'false',
    'where[status][equals]': 'approved',
    'where[syncNeedsReview][equals]': 'true',
    depth: '0',
    limit: '100',
    sort: '-noticedAt',
  })
  const result = await api.get<{ docs: RawImportSync[] }>(
    `/event-import-candidates?${params.toString()}`,
  )
  return result.docs.map((row) => ({
    id: String(row.id),
    event_id: relationId(row.event),
    title: row.title,
    starts_at: row.startsAt,
    time_known: row.timeKnown !== false,
    location_text: row.locationText ?? null,
    detail_url: row.detailUrl ?? null,
    origin_label: row.originLabel ?? null,
    notices: Array.isArray(row.syncNotices) ? (row.syncNotices as ImportSyncRow['notices']) : [],
    noticed_at: row.noticedAt ?? null,
  }))
}

/** "Převzít z webu" or "Beru na vědomí". */
export async function decideImportSync(id: string, action: 'apply' | 'dismiss'): Promise<void> {
  await api.post(`/import/candidates/${id}/sync`, { action })
}

export type ImportRunRow = {
  id: string
  status: 'running' | 'success' | 'unchanged' | 'failed' | 'skipped'
  error: string | null
  found: number | null
  created: number | null
  started_at: string
}

type RawImportRun = {
  id: number
  status: ImportRunRow['status']
  error?: string | null
  found?: number | null
  created?: number | null
  startedAt: string
}

const mapImportRun = (run: RawImportRun): ImportRunRow => ({
  id: String(run.id),
  status: run.status,
  error: run.error ?? null,
  found: run.found ?? null,
  created: run.created ?? null,
  started_at: run.startedAt,
})

/** How the manual import queued as `jobId` went — null while it waits for the worker. */
export async function loadImportRunByJob(jobId: string): Promise<ImportRunRow | null> {
  const params = new URLSearchParams({
    'where[jobId][equals]': jobId,
    sort: '-startedAt',
    depth: '0',
    limit: '1',
  })
  const result = await api.get<{ docs: RawImportRun[] }>(`/import-runs?${params.toString()}`)
  return result.docs[0] ? mapImportRun(result.docs[0]) : null
}

export async function loadLatestSourceRun(sourceId: string): Promise<ImportRunRow | null> {
  const params = new URLSearchParams({
    'where[source][equals]': sourceId,
    sort: '-startedAt',
    depth: '0',
    limit: '1',
  })
  const result = await api.get<{ docs: RawImportRun[] }>(`/import-runs?${params.toString()}`)
  return result.docs[0] ? mapImportRun(result.docs[0]) : null
}

/** Pasted text or a file someone else started that the worker is still reading. */
export async function loadRunningManualImports(
  municipalityId: string,
): Promise<ImportRunRow[]> {
  const since = new Date(
    Date.now() - IMPORT_LIMITS.runStaleMinutes * 60_000,
  ).toISOString()
  const params = new URLSearchParams({
    'where[municipality][equals]': municipalityId,
    'where[organization][exists]': 'false',
    'where[source][exists]': 'false',
    'where[status][equals]': 'running',
    'where[startedAt][greater_than]': since,
    depth: '0',
    limit: '10',
    sort: '-startedAt',
  })
  const result = await api.get<{ docs: RawImportRun[] }>(`/import-runs?${params.toString()}`)
  return result.docs.map(mapImportRun)
}

/** A pasted program on its way — `jobId` finds how it went (loadImportRunByJob). */
export async function importFromText(
  municipalityId: string,
  text: string,
): Promise<string | null> {
  const result = await api.post<{ jobId?: string | null }>('/import/text', {
    municipalityId: Number(municipalityId),
    text,
  })
  return result?.jobId ?? null
}

/** A PDF or photo of a programme, read by the same AI import. */
export async function importFromFile(
  municipalityId: string,
  file: { uri: string; name: string; type: string },
): Promise<string | null> {
  const form = new FormData()
  form.append('municipalityId', municipalityId)
  // React Native's FormData takes the file descriptor, not a Blob.
  form.append('file', { uri: file.uri, name: file.name, type: file.type } as unknown as Blob)
  const response = await fetch(`${API_ORIGIN}/api/import/file`, {
    method: 'POST',
    headers: authHeaders(),
    body: form,
  })
  const body = (await response.json().catch(() => null)) as {
    jobId?: string | null
    error?: string
  } | null
  if (!response.ok) {
    throw new ApiError(body?.error ?? 'Soubor se nepodařilo nahrát.', response.status)
  }
  return body?.jobId ?? null
}

// --- Exports ----------------------------------------------------------------------------------

export type ExportStatus = 'queued' | 'processing' | 'done' | 'failed'

export type ExportStatusResponse = {
  id: number
  status: ExportStatus
  fileName: string | null
  error: string | null
}

/** Everything of the obec as a ZIP of CSVs — any time, and what it takes along when its contract
 * ends. The worker renders it; `status` is polled until it settles. */
export async function requestMunicipalityArchive(municipalityId: string): Promise<string> {
  const result = await api.post<{ id: number }>('/exports', {
    kind: 'municipality-archive',
    format: 'zip',
    params: { municipalityId },
  })
  return String(result.id)
}

export async function loadExportStatus(exportId: string): Promise<ExportStatusResponse> {
  return api.get<ExportStatusResponse>(`/exports/${exportId}`)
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
  import_ai_enabled: boolean
  sms_enabled: boolean
}

export async function loadMunicipalityDetail(municipalityId: string): Promise<MunicipalityDetail> {
  const municipality = await api.get<{
    id: number
    name: string
    rulesForCreation?: string | null
    importAiEnabled?: boolean | null
    smsEnabled?: boolean | null
  }>(`/municipalities/${municipalityId}?depth=0`)
  return {
    id: String(municipality.id),
    name: municipality.name,
    rules_for_creation: municipality.rulesForCreation ?? 'approved_organizers',
    import_ai_enabled: municipality.importAiEnabled === true,
    sms_enabled: municipality.smsEnabled === true,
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
