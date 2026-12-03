import { api } from '@/lib/api'
import type { CategoryRow, MunicipalityRow } from '@/types'

/** `GET /api/reference` is the web's public, CDN-cached bundle of the three lists every screen
 * needs. One request replaces three and already carries mikroregion membership. */
type ReferencePayload = {
  municipalities: { id: number; name: string; lat?: number; lng?: number }[]
  categories: { id: number; name: string; icon?: string | null; color?: string | null }[]
  microregions: {
    id: number
    name: string
    mainMunicipality: number | null
    municipalities: number[]
  }[]
}

type Reference = {
  municipalities: MunicipalityRow[]
  categories: CategoryRow[]
  microregions: ReferencePayload['microregions']
}

const TTL_MS = 5 * 60 * 1000
let memo: { at: number; data: Promise<Reference> } | null = null

function fetchReference(): Promise<Reference> {
  const data = api
    .get<ReferencePayload>('/reference', { auth: false })
    .then((payload) => ({
      municipalities: (payload.municipalities ?? []).map((row) => ({
        id: String(row.id),
        name: row.name,
      })),
      categories: (payload.categories ?? []).map((row) => ({
        id: String(row.id),
        name: row.name,
        icon: row.icon ?? '',
        color: row.color ?? '',
      })),
      microregions: payload.microregions ?? [],
    }))
  memo = { at: Date.now(), data }
  data.catch(() => {
    if (memo?.data === data) memo = null
  })
  return data
}

export function loadReference(fresh = false): Promise<Reference> {
  if (!fresh && memo && Date.now() - memo.at < TTL_MS) return memo.data
  return fetchReference()
}

export async function loadMunicipalities(fresh = false): Promise<MunicipalityRow[]> {
  try {
    return (await loadReference(fresh)).municipalities
  } catch {
    // The reference bundle is the fast path; the plain collection keeps the app usable without it.
    const result = await api.get<{ docs: { id: number; name: string }[] }>(
      '/municipalities?limit=300&sort=name&depth=0',
      { auth: false },
    )
    return result.docs.map((row) => ({ id: String(row.id), name: row.name }))
  }
}

export async function loadCategories(fresh = false): Promise<CategoryRow[]> {
  try {
    return (await loadReference(fresh)).categories
  } catch {
    const result = await api.get<{
      docs: { id: number; name: string; icon?: string | null; color?: string | null }[]
    }>('/event-categories?limit=200&sort=name&depth=0', { auth: false })
    return result.docs.map((row) => ({
      id: String(row.id),
      name: row.name,
      icon: row.icon ?? '',
      color: row.color ?? '',
    }))
  }
}

/** The obec plus the rest of its mikroregion — the same set the web's home page shows, so a small
 * obec's residents see their neighbours' events too. A stand-alone obec is just itself. */
export async function loadRegionMunicipalityIds(municipalityId: string): Promise<string[]> {
  try {
    const { microregions } = await loadReference()
    const region = microregions.find((row) =>
      row.municipalities.some((id) => String(id) === municipalityId),
    )
    const ids = (region?.municipalities ?? []).map(String)
    return ids.includes(municipalityId) ? ids : [municipalityId]
  } catch {
    return [municipalityId]
  }
}
