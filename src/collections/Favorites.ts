import type { CollectionBeforeOperationHook, CollectionConfig } from 'payload'
import { APIError } from 'payload'

/** A person's own bookmark of an event ("Oblíbené"). Nobody else — not the obec's admin, not the
 * organizer — reads them: a list of what someone saved says more about them than a sign-up does. */

// The row is always the caller's own, whatever the body says — and one per event: saving twice
// (a double tap, two tabs) answers with the existing row's conflict instead of a second copy.
const ownAndSingle: CollectionBeforeOperationHook = async ({ args, operation, req }) => {
  if (operation !== 'create') return args
  const { data, overrideAccess } = args as { data?: { event?: unknown }; overrideAccess?: boolean }
  // Trusted internal writes (seed, tests) name the user themselves.
  if (overrideAccess === true) return args
  const user = req.user
  if (!user) throw new APIError('Nejste přihlášeni.', 401)
  const raw = data?.event
  const event = typeof raw === 'object' && raw !== null ? (raw as { id?: unknown }).id : raw
  if (typeof event !== 'number' && typeof event !== 'string') throw new APIError('Chybí akce.', 400)
  // Only an event the person may see at all — no bookmarking a draft by guessing its id.
  const visible = await req.payload.find({
    collection: 'events',
    where: { id: { equals: event } },
    limit: 1,
    depth: 0,
    overrideAccess: false,
    user,
    req,
  })
  if (visible.docs.length === 0) throw new APIError('Akce nebyla nalezena.', 404)
  const existing = await req.payload.find({
    collection: 'favorites',
    where: { and: [{ user: { equals: user.id } }, { event: { equals: event } }] },
    limit: 1,
    depth: 0,
    overrideAccess: true,
    req,
  })
  if (existing.docs.length > 0) throw new APIError('Akce už je v oblíbených.', 409)
  return { ...args, data: { ...data, user: user.id, event } }
}

export const Favorites: CollectionConfig = {
  slug: 'favorites',
  labels: { singular: 'Favorite', plural: 'Favorites' },
  admin: {
    defaultColumns: ['user', 'event', 'createdAt'],
    description: "A person's saved events (Oblíbené). Private to them.",
  },
  access: {
    read: ({ req: { user } }) => (user ? { user: { equals: user.id } } : false),
    create: ({ req: { user } }) => !!user,
    // Nothing on a bookmark to change — it is saved or removed.
    update: () => false,
    delete: ({ req: { user } }) => (user ? { user: { equals: user.id } } : false),
  },
  hooks: { beforeOperation: [ownAndSingle] },
  fields: [
    {
      name: 'user',
      type: 'relationship',
      relationTo: 'users',
      required: true,
      index: true,
      // Set from the session (ownAndSingle) — never taken from the request body.
      access: { update: () => false },
    },
    {
      name: 'event',
      type: 'relationship',
      relationTo: 'events',
      required: true,
      index: true,
    },
  ],
  timestamps: true,
}
