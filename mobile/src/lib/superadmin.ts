import { api } from '@/lib/api'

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
