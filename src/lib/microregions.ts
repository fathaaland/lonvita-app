import type { Payload, PayloadRequest } from 'payload'

import { cached as fromCache } from '@/lib/cache'
import { relationId } from '@/lib/relations'

/**
 * Mikroregion (Microregions): obce that share one view — their events show to each other's
 * residents, their volunteers help in each other's villages, and their organizations and obce
 * co-organize each other's events. Everything else stays with the obec. An obec belongs to one
 * region at most; one without a region is a region of its own.
 */

/** The obce `municipalityId` shares everything regional with — itself included, alone when it has
 * no region. */
export async function regionMunicipalityIds(
  payload: Payload,
  municipalityId: number | string,
  req?: PayloadRequest,
): Promise<string[]> {
  const key = `regionOf:${municipalityId}`
  const cached = req?.context?.[key] as string[] | undefined
  if (cached) return cached
  const load = async (): Promise<string[]> => {
    const region = await payload.find({
      collection: 'microregions',
      where: { municipalities: { in: [municipalityId] } },
      select: { municipalities: true },
      depth: 0,
      limit: 1,
      overrideAccess: true,
      req,
    })
    const ids = region.docs[0]
      ? ((region.docs[0].municipalities ?? []) as unknown[])
          .map(relationId)
          .filter((id): id is string => id !== null)
      : []
    return ids.includes(String(municipalityId)) ? ids : [String(municipalityId)]
  }
  // Inside a transaction (a write) straight from the database: the write may be the one changing the
  // region, and what it reads must be what it is about to commit. Elsewhere from the Redis cache,
  // bumped once a region change commits (Microregions hooks).
  const result = req?.transactionID
    ? await load()
    : await fromCache('reference', `region:${municipalityId}`, REGION_TTL_SECONDS, load)
  if (req?.context) req.context[key] = result
  return result
}

const REGION_TTL_SECONDS = 60 * 60

/** Whether two obce are the same one or share a region. */
export async function inSameRegion(
  payload: Payload,
  a: number | string | null | undefined,
  b: number | string | null | undefined,
  req?: PayloadRequest,
): Promise<boolean> {
  if (a == null || b == null) return false
  if (String(a) === String(b)) return true
  return (await regionMunicipalityIds(payload, a, req)).includes(String(b))
}
