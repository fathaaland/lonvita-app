import type { PayloadRequest } from 'payload'

/**
 * The superadmin's "Smazat natrvalo" (POST /api/superadmin/force-delete): a delete that takes along
 * whatever would otherwise refuse it — an obec's upcoming events, the events a user or an organization
 * runs — and tells nobody. Set on the request's context by that endpoint alone; honoured only for a
 * platform admin, so a context flag that slipped in elsewhere can't widen anyone else's delete.
 */
export const FORCE_DELETE_CONTEXT = 'forceDelete'

export const isForceDelete = (req: PayloadRequest): boolean =>
  req.context?.[FORCE_DELETE_CONTEXT] === true && req.user?.role === 'admin'
