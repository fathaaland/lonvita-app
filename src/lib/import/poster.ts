import sharp from 'sharp'

import type { PosterImage } from './ai'
import { IMPORT_LIMITS } from './contracts'
import { sniffFileType, type FetchedResource } from './fetch'

/** Smaller than this on either side — an icon or a thumbnail, nothing to read on it. */
const MIN_EDGE_PX = 200

/**
 * The main image of an event's page, ready for the model: fetched like any page (robots.txt, the
 * public internet only, the size cap), a JPEG, PNG or WebP by its bytes, and scaled down to what the
 * model reads anyway (IMPORT_LIMITS.posterMaxEdgePx) — a 5 MB photo from a phone costs no more than a
 * small one. Null when it isn't a picture worth reading.
 */
export async function loadPoster(
  url: string,
  fetchUrl: (url: string) => Promise<FetchedResource>,
): Promise<PosterImage | null> {
  const resource = await fetchUrl(url)
  const type = sniffFileType(resource.body)
  if (type !== 'image/jpeg' && type !== 'image/png' && type !== 'image/webp') return null
  const image = sharp(resource.body, { failOn: 'error', limitInputPixels: 50_000_000 })
  const { width = 0, height = 0 } = await image.metadata()
  if (width < MIN_EDGE_PX || height < MIN_EDGE_PX) return null
  const max = IMPORT_LIMITS.posterMaxEdgePx
  if (width <= max && height <= max && resource.body.length <= 1_500_000) {
    return { data: resource.body, mimeType: type }
  }
  const data = await image
    .rotate()
    .resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer()
  return { data, mimeType: 'image/jpeg' }
}
