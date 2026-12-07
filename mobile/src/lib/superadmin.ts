import { api } from '@/lib/api'
import {
  ORGANIZER_ROLE_KIND,
  namesByUserIds,
  type CoOrganizingRequestRow,
  type OrganizerRequestKind,
  type ReviewComplaintRow,
} from '@/lib/admin'

/** The platform's superadmin (Users.role === 'admin') — obce and people across the whole platform.
 * Mirrors the web's `superadmin-queries.ts`, so both surfaces send the same payloads. */

type RawRelation = number | { id: number } | null

const relationId = (value: RawRelation | undefined): string | null =>
  value == null ? null : String(typeof value === 'object' ? value.id : value)

// --- Obce ---------------------------------------------------------------------------------

export type SuperAdminMunicipality = {
  id: string
  name: string
  description: string | null
  lat: number | null
  lng: number | null
  /** Whether anyone holds "municipality_admin" there — without one its requests wait on us. */
  has_admin: boolean
}

type RawMunicipality = {
  id: number
  name: string
  description?: string | null
  lat?: number | null
  lng?: number | null
}

export async function loadSuperAdminMunicipalities(): Promise<SuperAdminMunicipality[]> {
  const roleParams = new URLSearchParams({
    'where[role][equals]': 'municipality_admin',
    depth: '0',
    limit: '2000',
  })
  const [municipalities, adminRoles] = await Promise.all([
    api.get<{ docs: RawMunicipality[] }>('/municipalities?sort=name&limit=500&depth=0'),
    api.get<{ docs: { municipality: RawRelation }[] }>(
      `/user-roles?${roleParams.toString()}`,
    ),
  ])
  const administered = new Set(
    adminRoles.docs.map((role) => relationId(role.municipality)).filter(Boolean),
  )
  return municipalities.docs.map((municipality) => ({
    id: String(municipality.id),
    name: municipality.name,
    description: municipality.description ?? null,
    lat: municipality.lat ?? null,
    lng: municipality.lng ?? null,
    has_admin: administered.has(String(municipality.id)),
  }))
}

export type MunicipalityInput = {
  name: string
  description: string
  lat: number
  lng: number
}

export async function createSuperAdminMunicipality(input: MunicipalityInput): Promise<void> {
  await api.post('/municipalities', {
    name: input.name.trim(),
    description: input.description.trim() || null,
    lat: input.lat,
    lng: input.lng,
  })
}

export async function updateSuperAdminMunicipality(
  municipalityId: string,
  input: MunicipalityInput,
): Promise<void> {
  await api.patch(`/municipalities/${municipalityId}`, {
    name: input.name.trim(),
    description: input.description.trim() || null,
    lat: input.lat,
    lng: input.lng,
  })
}

export async function deleteSuperAdminMunicipality(municipalityId: string): Promise<void> {
  await api.del(`/municipalities/${municipalityId}`)
}

// --- Uživatelé ----------------------------------------------------------------------------

export type Gender = 'zena' | 'muz' | 'jine' | 'neuvedeno'

export type SuperAdminCommunityRole = {
  id: string
  role: 'municipality_admin' | 'organizer' | 'prescriber'
  municipality_id: string
  municipality_name: string
  volunteer_access: boolean
}

export type SuperAdminUser = {
  id: string
  email: string
  platform_role: 'admin' | 'user'
  /** null when the account has no profile row yet — nothing to edit in that case. */
  profile_id: string | null
  full_name: string | null
  home_municipality_id: string | null
  home_municipality_name: string | null
  date_of_birth: string | null
  gender: Gender
  phone: string | null
  interest_ids: string[]
  community_roles: SuperAdminCommunityRole[]
}

type RawUser = { id: number; email: string; role: 'admin' | 'user' }
type RawProfile = {
  id: number
  user: RawRelation
  fullName: string
  municipality?: RawRelation
  dateOfBirth?: string | null
  gender?: Gender | null
  phone?: string | null
  interests?: RawRelation[] | null
}
type RawUserRole = {
  id: number
  user: RawRelation
  municipality: RawRelation
  role: SuperAdminCommunityRole['role']
  volunteerAccess?: boolean | null
}

export async function loadSuperAdminUsers(): Promise<SuperAdminUser[]> {
  const params = new URLSearchParams({
    'where[anonymizedAt][exists]': 'false',
    sort: 'email',
    depth: '0',
    limit: '1000',
  })
  const [users, profiles, roles, municipalities] = await Promise.all([
    api.get<{ docs: RawUser[] }>(`/users?${params.toString()}`),
    api.get<{ docs: RawProfile[] }>('/profiles?depth=0&limit=1000'),
    api.get<{ docs: RawUserRole[] }>('/user-roles?depth=0&limit=2000'),
    api.get<{ docs: RawMunicipality[] }>('/municipalities?depth=0&limit=500'),
  ])

  const municipalityName = new Map(
    municipalities.docs.map((municipality) => [String(municipality.id), municipality.name]),
  )
  const profileByUser = new Map(
    profiles.docs.map((profile) => [relationId(profile.user) ?? '', profile]),
  )
  const rolesByUser = new Map<string, RawUserRole[]>()
  for (const role of roles.docs) {
    const userId = relationId(role.user)
    if (!userId) continue
    const list = rolesByUser.get(userId) ?? []
    list.push(role)
    rolesByUser.set(userId, list)
  }

  return users.docs.map((user) => {
    const userId = String(user.id)
    const profile = profileByUser.get(userId)
    const homeMunicipalityId = profile ? relationId(profile.municipality) : null
    return {
      id: userId,
      email: user.email,
      platform_role: user.role,
      profile_id: profile ? String(profile.id) : null,
      full_name: profile?.fullName ?? null,
      home_municipality_id: homeMunicipalityId,
      home_municipality_name: homeMunicipalityId
        ? (municipalityName.get(homeMunicipalityId) ?? null)
        : null,
      date_of_birth: profile?.dateOfBirth ? profile.dateOfBirth.slice(0, 10) : null,
      gender: profile?.gender ?? 'neuvedeno',
      phone: profile?.phone ?? null,
      interest_ids: (profile?.interests ?? [])
        .map(relationId)
        .filter((id): id is string => Boolean(id)),
      community_roles: (rolesByUser.get(userId) ?? []).map((role) => {
        const municipalityId = relationId(role.municipality) ?? ''
        return {
          id: String(role.id),
          role: role.role,
          municipality_id: municipalityId,
          municipality_name: municipalityName.get(municipalityId) ?? 'Neznámá obec',
          volunteer_access: Boolean(role.volunteerAccess),
        }
      }),
    }
  })
}

export type UserProfileInput = {
  fullName: string
  /** null = "bez obce". */
  municipalityId: string | null
  dateOfBirth: string | null
  gender: Gender
  phone: string | null
  interestIds: string[]
}

export async function updateSuperAdminUserProfile(
  profileId: string,
  input: UserProfileInput,
): Promise<void> {
  await api.patch(`/profiles/${profileId}`, {
    fullName: input.fullName.trim(),
    municipality: input.municipalityId ? Number(input.municipalityId) : null,
    dateOfBirth: input.dateOfBirth,
    gender: input.gender,
    phone: input.phone?.trim() || null,
    interests: input.interestIds.map(Number),
  })
}

export async function createSuperAdminUser(
  input: UserProfileInput & { email: string; password: string },
): Promise<void> {
  await api.post('/superadmin/create-user', {
    email: input.email.trim(),
    password: input.password,
    fullName: input.fullName.trim(),
    municipality: input.municipalityId ? Number(input.municipalityId) : null,
    dateOfBirth: input.dateOfBirth,
    gender: input.gender,
    phone: input.phone?.trim() || null,
    interests: input.interestIds.map(Number),
  })
}

/** "Smazat účet" — anonymizes rather than deletes, so the obce keep what the person took part in. */
export async function anonymizeSuperAdminUser(userId: string): Promise<void> {
  await api.post(`/superadmin/users/${userId}/anonymize`)
}

// --- Community roles ----------------------------------------------------------------------

export async function grantSuperAdminRole(
  userId: string,
  municipalityId: string,
  role: 'municipality_admin' | 'organizer',
): Promise<void> {
  await api.post('/user-roles', {
    user: Number(userId),
    municipality: Number(municipalityId),
    role,
  })
}

export async function revokeSuperAdminRole(userRoleId: string): Promise<void> {
  await api.del(`/user-roles/${userRoleId}`)
}

export async function setSuperAdminVolunteerAccess(
  userRoleId: string,
  volunteerAccess: boolean,
): Promise<void> {
  await api.post(`/user-roles/${userRoleId}/volunteer-access`, { volunteerAccess })
}

// --- Žádosti napříč obcemi ---------------------------------------------------------------

type RawOrganizerRequest = {
  id: number
  user: RawRelation
  municipality: RawRelation
  reason?: string | null
  organizationName?: string | null
  organizationType?: string | null
  kind?: OrganizerRequestKind | null
  volunteerAccessRequested?: boolean | null
  createdAt: string
}

export type PlatformOrganizerRequest = {
  id: string
  user_id: string
  full_name: string
  reason: string | null
  organization_name: string | null
  organization_type: string | null
  kind: OrganizerRequestKind
  volunteer_access_requested: boolean
  created_at: string
  municipality_id: string
  municipality_name: string
}

async function municipalityNames(): Promise<Map<string, string>> {
  const result = await api.get<{ docs: RawMunicipality[] }>(
    '/municipalities?depth=0&limit=500',
  )
  return new Map(result.docs.map((municipality) => [String(municipality.id), municipality.name]))
}

/** Pending role requests in every obec — the platform decides where no obce admin does. */
export async function loadPlatformOrganizerRequests(): Promise<PlatformOrganizerRequest[]> {
  const params = new URLSearchParams({
    'where[status][equals]': 'pending',
    sort: 'createdAt',
    depth: '0',
    limit: '1000',
  })
  const [result, names] = await Promise.all([
    api.get<{ docs: RawOrganizerRequest[] }>(`/organizer-requests?${params.toString()}`),
    municipalityNames(),
  ])
  const userNames = await namesByUserIds(
    result.docs.map((request) => relationId(request.user) ?? '').filter(Boolean),
  )
  return result.docs.map((request) => {
    const userId = relationId(request.user) ?? ''
    const municipalityId = relationId(request.municipality) ?? ''
    return {
      id: String(request.id),
      user_id: userId,
      full_name: userNames.get(userId) ?? 'Účastník',
      reason: request.reason ?? null,
      organization_name: request.organizationName ?? null,
      organization_type: request.organizationType ?? null,
      kind: request.kind ?? ORGANIZER_ROLE_KIND,
      volunteer_access_requested: Boolean(request.volunteerAccessRequested),
      created_at: request.createdAt,
      municipality_id: municipalityId,
      municipality_name: names.get(municipalityId) ?? 'Neznámá obec',
    }
  })
}

type RawCoOrganizingRequest = {
  id: number
  event: RawRelation
  eventTitle: string
  organizationName: string
  municipality: RawRelation
  requestedBy: RawRelation
  createdAt: string
  expiresAt: string
}

export type PlatformCoOrganizingRequest = CoOrganizingRequestRow & {
  municipality_id: string
  municipality_name: string
}

/** The obec's own organization invited to co-organize, in every obec at once. */
export async function loadPlatformCoOrganizingRequests(): Promise<
  PlatformCoOrganizingRequest[]
> {
  const params = new URLSearchParams({
    'where[organizationOwner][exists]': 'false',
    'where[status][equals]': 'pending',
    'where[expiresAt][greater_than]': new Date().toISOString(),
    sort: 'createdAt',
    depth: '0',
    limit: '1000',
  })
  const [result, names] = await Promise.all([
    api.get<{ docs: RawCoOrganizingRequest[] }>(
      `/co-organizing-requests?${params.toString()}`,
    ),
    municipalityNames(),
  ])
  const userNames = await namesByUserIds(
    result.docs.map((request) => relationId(request.requestedBy) ?? '').filter(Boolean),
  )
  return result.docs.map((request) => {
    const municipalityId = relationId(request.municipality) ?? ''
    return {
      id: String(request.id),
      event_id: relationId(request.event) ?? '',
      event_title: request.eventTitle,
      organization_name: request.organizationName,
      requested_by_name:
        userNames.get(relationId(request.requestedBy) ?? '') ?? 'Organizátor',
      created_at: request.createdAt,
      expires_at: request.expiresAt,
      municipality_id: municipalityId,
      municipality_name: names.get(municipalityId) ?? 'Neznámá obec',
    }
  })
}

/** Complaints about reviews the obec is a party to — the platform decides those. */
export async function loadPlatformReviewComplaints(): Promise<ReviewComplaintRow[]> {
  const result = await api.get<{ docs: ReviewComplaintRow[] }>(
    '/review-complaints/platform',
  )
  return result.docs
}

// --- Organizace ----------------------------------------------------------------------------

export type OrganizationType = 'business' | 'association' | 'individual'
export type AnyOrganizationType = OrganizationType | 'municipality'

export const ORGANIZATION_TYPES: { value: OrganizationType; label: string }[] = [
  { value: 'business', label: 'Podnik' },
  { value: 'association', label: 'Spolek' },
  { value: 'individual', label: 'Jednotlivec' },
]

export function organizationTypeLabel(type: string): string {
  if (type === 'municipality') return 'Obec'
  return ORGANIZATION_TYPES.find((option) => option.value === type)?.label ?? 'Jednotlivec'
}

export type SuperAdminOrganization = {
  id: string
  name: string
  type: AnyOrganizationType
  /** Null for the obec's own organization — it belongs to the obec, not a person. */
  owner_id: string | null
  municipality_id: string
}

type RawOrganization = {
  id: number
  name: string
  type: AnyOrganizationType
  owner?: RawRelation
  municipality: RawRelation
}

export async function loadSuperAdminOrganizations(): Promise<SuperAdminOrganization[]> {
  const result = await api.get<{ docs: RawOrganization[] }>(
    '/organizations?sort=name&depth=0&limit=2000',
  )
  return result.docs.map((organization) => ({
    id: String(organization.id),
    name: organization.name,
    type: organization.type,
    owner_id: relationId(organization.owner),
    municipality_id: relationId(organization.municipality) ?? '',
  }))
}

export async function createSuperAdminOrganization(input: {
  name: string
  type: OrganizationType
  ownerId: string
  municipalityId: string
}): Promise<void> {
  await api.post('/organizations', {
    name: input.name.trim(),
    type: input.type,
    owner: Number(input.ownerId),
    municipality: Number(input.municipalityId),
  })
}

export async function updateSuperAdminOrganization(
  organizationId: string,
  input: { name: string; type?: OrganizationType },
): Promise<void> {
  await api.patch(`/organizations/${organizationId}`, {
    name: input.name.trim(),
    ...(input.type ? { type: input.type } : {}),
  })
}

export async function deleteSuperAdminOrganization(organizationId: string): Promise<void> {
  await api.del(`/organizations/${organizationId}`)
}

// --- Mikroregiony --------------------------------------------------------------------------

export type Microregion = {
  id: string
  name: string
  main_municipality_id: string | null
  municipality_ids: string[]
}

type RawMicroregion = {
  id: number
  name: string
  mainMunicipality?: RawRelation
  municipalities?: RawRelation[] | null
}

export async function loadMicroregions(): Promise<Microregion[]> {
  const result = await api.get<{ docs: RawMicroregion[] }>(
    '/microregions?depth=0&limit=500&sort=name',
  )
  return result.docs.map((region) => ({
    id: String(region.id),
    name: region.name,
    main_municipality_id: relationId(region.mainMunicipality),
    municipality_ids: (region.municipalities ?? [])
      .map(relationId)
      .filter((id): id is string => Boolean(id)),
  }))
}

/** Upcoming events co-organized across obce that would stop sharing a region — saving with these
 * member obce (none = the region deleted). They run on to their end. */
export async function loadMicroregionImpact(
  regionId: string,
  municipalityIds: string[],
): Promise<{ id: string; title: string }[]> {
  const params = new URLSearchParams({
    regionId,
    municipalityIds: municipalityIds.join(','),
  })
  const result = await api.get<{ events: { id: string; title: string }[] }>(
    `/admin/microregions/impact?${params.toString()}`,
  )
  return result.events
}

export type MicroregionInput = {
  name: string
  mainMunicipalityId: string
  municipalityIds: string[]
}

export async function createMicroregion(input: MicroregionInput): Promise<void> {
  await api.post('/microregions', {
    name: input.name.trim(),
    mainMunicipality: Number(input.mainMunicipalityId),
    municipalities: input.municipalityIds.map(Number),
  })
}

export async function updateMicroregion(
  regionId: string,
  input: MicroregionInput,
): Promise<void> {
  await api.patch(`/microregions/${regionId}`, {
    name: input.name.trim(),
    mainMunicipality: Number(input.mainMunicipalityId),
    municipalities: input.municipalityIds.map(Number),
  })
}

export async function deleteMicroregion(regionId: string): Promise<void> {
  await api.del(`/microregions/${regionId}`)
}
