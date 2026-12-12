import type { CollectionBeforeOperationHook, CollectionConfig } from 'payload'

/** Most documents one REST read hands out to anybody but the platform's admin — the largest page the
 * app itself asks for (integrations/payload/admin-queries getAllDocs, which walks the pages). */
export const MAX_READ_LIMIT = 1000

/** Deepest population over REST — as deep as the app goes (an event with its organization's media). */
export const MAX_READ_DEPTH = 2

type ReadArgs = { limit?: unknown; depth?: unknown; pagination?: unknown }

/**
 * The arguments with their size bounded. Payload takes `?limit=0` (or `?pagination=false`) as "every
 * document" and populates ten levels deep, for a signed-out visitor too: one URL could read a whole
 * table. Clamped rather than refused — `hasNextPage` in the answer says there is more.
 */
export const boundRead = <T extends ReadArgs>(args: T): T => {
  const bounded: T = { ...args }
  const { limit, depth } = args
  // Left out, it's Payload's own 10 a page — except without pagination, where it means everything.
  if (
    limit === undefined
      ? args.pagination === false
      : !(Number.isInteger(limit) && Number(limit) >= 1 && Number(limit) <= MAX_READ_LIMIT)
  ) {
    bounded.limit = MAX_READ_LIMIT
  }
  if (depth !== undefined && !(Number.isInteger(depth) && Number(depth) >= 0 && Number(depth) <= MAX_READ_DEPTH)) {
    bounded.depth = MAX_READ_DEPTH
  }
  return bounded
}

/**
 * Only for a request over REST, which leaves `overrideAccess` undefined — the Local API (our own
 * routes, the worker, exports) always says true or false and knows what it asks for. The platform's
 * admin isn't bounded: their overviews read whole tables on purpose.
 */
const boundRestRead: CollectionBeforeOperationHook = ({ args, operation, overrideAccess, req }) => {
  if (operation !== 'read' || overrideAccess !== undefined || req.user?.role === 'admin') return args
  return boundRead(args)
}

/** Attached centrally in payload.config, so a new collection is covered by construction. */
export const withReadBounds = (collection: CollectionConfig): CollectionConfig => ({
  ...collection,
  hooks: {
    ...collection.hooks,
    beforeOperation: [...(collection.hooks?.beforeOperation ?? []), boundRestRead],
  },
})
