import { api } from '@/lib/api'

/** The role rows behind the organizer/admin powers the web's AuthContext exposes. The app keeps
 * the same split: a global role says "organizer", while a UserRole row ties that power to an obec. */

type RawUserRole = {
  role?: string | null
  municipality?: number | { id: number } | null
  volunteerAccess?: boolean | null
}

const relationId = (value: number | { id: number } | null | undefined): string | null =>
  value == null ? null : String(typeof value === 'object' ? value.id : value)

export async function loadRoleMunicipalityIds(userId: string, role: string): Promise<string[]> {
  const result = await api.get<{ docs: RawUserRole[] }>(
    `/user-roles?where[user][equals]=${encodeURIComponent(userId)}&where[role][equals]=${encodeURIComponent(role)}&limit=100&depth=0`,
  )
  return result.docs
    .map((row) => relationId(row.municipality))
    .filter((id): id is string => Boolean(id))
}

/** Obce whose volunteer pool this account reaches — every one it administers (added by the caller)
 * plus those where it organizes with the obec's permission. */
export async function loadVolunteerAccessMunicipalityIds(userId: string): Promise<string[]> {
  const result = await api.get<{ docs: RawUserRole[] }>(
    `/user-roles?where[user][equals]=${encodeURIComponent(userId)}&where[role][equals]=organizer&where[volunteerAccess][equals]=true&limit=100&depth=0`,
  )
  return result.docs
    .map((row) => relationId(row.municipality))
    .filter((id): id is string => Boolean(id))
}

/** Of these obce, the ones that let their organizers found events — not "municipality_only". */
export async function loadMunicipalityIdsOpenToOrganizers(
  municipalityIds: string[],
): Promise<string[]> {
  if (municipalityIds.length === 0) return []
  const params = new URLSearchParams()
  municipalityIds.forEach((id, index) => params.append(`where[id][in][${index}]`, id))
  params.set('where[rulesForCreation][not_equals]', 'municipality_only')
  params.set('limit', '200')
  params.set('depth', '0')
  const result = await api.get<{ docs: { id: number }[] }>(`/municipalities?${params.toString()}`)
  return result.docs.map((row) => String(row.id))
}
