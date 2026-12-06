import { afterCommit } from '@/lib/after-commit'

import { invalidateCache } from './index'

import type { CollectionAfterChangeHook, CollectionAfterDeleteHook } from 'payload'

/**
 * For the collections behind the `reference` cache (obce, event categories, mikroregiony): every
 * cached list and region goes stale once the change has committed — not before, or a reader could
 * load the old rows again under the new version (lib/cache).
 */
export const invalidateReferenceOnChange: CollectionAfterChangeHook = async ({ req, doc }) => {
  await afterCommit(req, () => invalidateCache('reference'))
  return doc
}

export const invalidateReferenceOnDelete: CollectionAfterDeleteHook = async ({ req, doc }) => {
  await afterCommit(req, () => invalidateCache('reference'))
  return doc
}
