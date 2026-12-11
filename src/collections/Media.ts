import type { Access, CollectionConfig } from 'payload'

import { isLoggedIn } from './access/shared'

/**
 * The files themselves stay public (event covers on the anonymous homepage, populated through
 * events/organizations/profiles with depth). What's closed is enumerating the collection: a plain
 * GET /api/media used to list every upload with its alt — for avatars that's the person's name.
 * A direct REST read on media now has to name the rows it wants (findByID, or `where[id]`, which
 * is how the app looks up avatars), and anonymous visitors get no direct REST access at all.
 */
const readMedia: Access = ({ req, isReadingStaticFile }) => {
  if (isReadingStaticFile || req.user?.role === 'admin') return true
  const direct = req.routeParams?.collection === 'media'
  if (!direct) return true
  if (!req.user) return false
  if (req.routeParams?.id) return true
  const where = (req.query as { where?: Record<string, unknown> } | undefined)?.where
  return Boolean(where && typeof where === 'object' && namesRows(where.id))
}

/** How many rows one lookup may name — the app asks for one list of avatars at a time (getAvatarUrlsByUser, limit 500). */
const MAX_NAMED_MEDIA = 500

/** `where[id][equals]=…` or `where[id][in]=…` (a bounded list) — naming rows. A range
 * (`greater_than=0`), `exists`, `not_equals` or `not_in` would enumerate the collection again. */
const namesRows = (condition: unknown): boolean => {
  if (!condition || typeof condition !== 'object') return false
  const operators = Object.entries(condition as Record<string, unknown>)
  if (operators.length === 0) return false
  return operators.every(([operator, value]) => {
    if (operator === 'equals') return typeof value === 'string' || typeof value === 'number'
    if (operator === 'in') {
      const ids = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : null
      return ids !== null && ids.length > 0 && ids.length <= MAX_NAMED_MEDIA
    }
    return false
  })
}

export const Media: CollectionConfig = {
  slug: 'media',
  access: {
    read: readMedia,
    // Event covers, avatars and organization logos are uploaded straight from the browser.
    create: isLoggedIn,
    // Spelled out because Payload's default for a missing operation is "any signed-in user" —
    // which let anybody PATCH a new file over someone else's event photo, or DELETE it. Nothing in
    // the app edits or removes a media row over REST: a replaced photo is a new upload, and
    // account anonymization removes files through the Local API (overrideAccess).
    update: ({ req: { user } }) => user?.role === 'admin',
    delete: ({ req: { user } }) => user?.role === 'admin',
  },
  fields: [
    {
      name: 'alt',
      type: 'text',
      required: true,
    },
  ],
  upload: {
    // Formats every browser can display — e.g. a HEIC upload used to be stored as
    // application/octet-stream with no card crop, and then never rendered anywhere.
    mimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
    // The original is re-encoded, not stored as sent: sharp turns it upright by its EXIF orientation and
    // drops the metadata (withMetadata stays off) — a phone photo's EXIF carries where it was taken, and
    // the original is public on R2. The browser re-encodes only big photos (lib/image.ts lets a small JPEG
    // through as is), and an API upload skips the browser altogether. Same cap as the browser's 2560 px.
    resizeOptions: { width: 2560, height: 2560, fit: 'inside', withoutEnlargement: true },
    // Brief §4 "Nahrání fotografie k akci, s pevně daným ořezem pro přehledovou stránku" —
    // a fixed 16:10 crop (matches EventCard's aspect-[16/10]) so the overview grid never has
    // ragged/empty space. `crop`/`focalPoint` default to true, giving the uploader a cropper.
    imageSizes: [
      // The event photo as the cards and the detail show it — downscaled, not cropped, so the
      // organizer's framing (Events imagePositionX/Y, object-position) still applies. A card is at
      // most ~480 CSS px wide, so 960 covers a 2× screen; the original (up to 2560 px) is left for
      // the detail on a big screen (srcSet).
      {
        name: 'display',
        width: 960,
        withoutEnlargement: true,
      },
      {
        name: 'card',
        width: 800,
        height: 500,
        position: 'centre',
      },
      // Profile photos — a square crop so a portrait phone photo fills the round avatar
      // instead of being squashed, and lists of participants don't pull full-size originals.
      {
        name: 'avatar',
        width: 320,
        height: 320,
        position: 'centre',
      },
    ],
    adminThumbnail: 'card',
  },
}
