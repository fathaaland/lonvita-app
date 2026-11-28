/** What GET /api/reference answers — the public lists every page needs (see the route). */
export type ReferenceData = {
  municipalities: { id: number; name: string; lat: number; lng: number }[]
  categories: { id: number; name: string; icon: string; color: string }[]
  microregions: { id: number; name: string; mainMunicipality: number | null; municipalities: number[] }[]
}
