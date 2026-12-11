import { createHash } from 'node:crypto'

import type { Payload } from 'payload'
import sharp from 'sharp'

import { logger, serializeError } from '@/lib/logger'

import { sniffFileType, type FetchedResource } from './fetch'

/** Narrower or lower than this — an icon or a thumbnail, not the event's picture. */
const MIN_EDGE_PX = 200
/** The longest edge an imported picture is kept at — what the event's detail shows at most. */
const MAX_EDGE_PX = 2000

/**
 * The event's picture on its source saved as media, for the candidate and — once taken over — the
 * event (lib/import/approve). Fetched like any page (`fetchUrl`: robots.txt, the public internet only,
 * the size cap), a JPEG, PNG or WebP by its bytes, at least MIN_EDGE_PX a side, scaled down to
 * MAX_EDGE_PX and saved as JPEG. Null when it isn't a picture worth keeping or can't be had — never
 * fails the import. A candidate decided against leaves it to the nightly clean-up (data-retention
 * `orphaned-uploads`, which spares only a pending candidate's picture).
 */
export async function saveEventImage(
  payload: Payload,
  url: string,
  alt: string,
  fetchUrl: (url: string) => Promise<FetchedResource>,
): Promise<number | null> {
  try {
    const resource = await fetchUrl(url)
    const type = sniffFileType(resource.body)
    if (type !== 'image/jpeg' && type !== 'image/png' && type !== 'image/webp') return null
    const image = sharp(resource.body, { failOn: 'error', limitInputPixels: 50_000_000 })
    const { width = 0, height = 0 } = await image.metadata()
    if (width < MIN_EDGE_PX || height < MIN_EDGE_PX) return null
    const data = await image
      .rotate()
      .resize({ width: MAX_EDGE_PX, height: MAX_EDGE_PX, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer()
    const name = `import-${createHash('sha1').update(url).digest('hex').slice(0, 16)}.jpg`
    const media = await payload.create({
      collection: 'media',
      data: { alt: alt.slice(0, 200) || 'Fotografie akce' },
      file: { data, mimetype: 'image/jpeg', name, size: data.length },
      overrideAccess: true,
    })
    return media.id
  } catch (error) {
    logger.info('Event image not saved', { event: 'import.image_not_saved', url, ...serializeError(error) })
    return null
  }
}
