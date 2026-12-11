import { NextResponse } from 'next/server'
import { z } from 'zod'
import { parseJsonBody } from '@/lib/api/body'
import { commitTransaction, createLocalReq, getPayload, initTransaction, killTransaction, type CollectionSlug } from 'payload'

import config from '@payload-config'
import { writeAuditLog } from '@/collections/shared/auditLog'
import { FORCE_DELETE_CONTEXT } from '@/collections/shared/forceDelete'
import { logger, serializeError } from '@/lib/logger'
import { authUser } from '@/lib/auth/request-user'

/** Longer than the project's default: an obec or an account can take hundreds of rows along. */
export const maxDuration = 60

/**
 * What the superadmin may delete for good, whatever would normally refuse it. Left out on purpose:
 * the records that are evidence (audit log, security events, system logs, consents), the billing ledger
 * (SMS messages, AI usage, monthly user snapshots) and the outbox — deleting those would hide what
 * happened, not clean anything up. A profile or a sign-in identity goes with its account.
 */
const FORCE_DELETABLE = {
  municipalities: 'name',
  microregions: 'name',
  users: 'email',
  events: 'title',
  'user-roles': 'role',
  organizations: 'name',
  registrations: 'status',
  'event-categories': 'name',
  'event-sources': 'url',
  'event-import-candidates': 'title',
  'import-runs': 'status',
  'event-feedback': 'id',
  'volunteer-invitations': 'status',
  'volunteer-ratings': 'id',
  'review-complaints': 'status',
  'pool-invitations': 'status',
  'organizer-requests': 'status',
  'co-organizing-requests': 'status',
  'event-deletion-requests': 'status',
  'legal-requirements': 'code',
  notifications: 'title',
  exports: 'kind',
  media: 'filename',
} as const satisfies Partial<Record<CollectionSlug, string>>

type ForceDeletable = keyof typeof FORCE_DELETABLE
const isForceDeletable = (value: unknown): value is ForceDeletable =>
  typeof value === 'string' && Object.hasOwn(FORCE_DELETABLE, value)

/**
 * The superadmin panel's "Smazat natrvalo": deletes one record of any of the collections above for
 * good, in one transaction — an obec with its upcoming events, an account with the events it
 * organizes, an organization with the events it runs (shared/forceDelete). Nobody is told; the audit
 * log keeps who deleted what.
 *
 * POST /api/superadmin/force-delete  { collection, id } → { deleted: true }
 */
export async function POST(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user || user.role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const parsed = await parseJsonBody(request, z.object({ collection: z.unknown(), id: z.unknown() }), {
    message: 'Tohle natrvalo smazat nejde.',
  })
  if (!parsed.ok) return parsed.response
  const { collection } = parsed.data
  const id = Number(parsed.data.id)
  if (!isForceDeletable(collection)) return NextResponse.json({ error: 'Tohle natrvalo smazat nejde.' }, { status: 400 })
  if (!(id > 0)) return NextResponse.json({ error: 'Chybí platné ID.' }, { status: 400 })
  if (collection === 'users' && id === Number(user.id)) {
    return NextResponse.json({ error: 'Vlastní účet takhle smazat nejde.' }, { status: 400 })
  }

  const found = await payload.find({ collection, where: { id: { equals: id } }, depth: 0, limit: 1, overrideAccess: true })
  const doc = found.docs[0] as unknown as Record<string, unknown> | undefined
  if (!doc) return NextResponse.json({ error: 'Záznam už neexistuje.' }, { status: 404 })
  const label = doc[FORCE_DELETABLE[collection]] ?? null

  const req = await createLocalReq({ user, context: { [FORCE_DELETE_CONTEXT]: true } }, payload)
  const shouldCommit = await initTransaction(req)
  try {
    await payload.delete({ collection, id, overrideAccess: true, context: { [FORCE_DELETE_CONTEXT]: true }, req })
    if (shouldCommit) await commitTransaction(req)
  } catch (error) {
    if (shouldCommit) await killTransaction(req)
    const status = (error as { status?: number }).status
    logger.error('Force delete failed', { event: 'superadmin.force_delete_failed', collection, id, ...serializeError(error) })
    // A refusal a hook spelled out still applies (e.g. the obec's own organization goes only with the obec).
    if (status && status < 500) return NextResponse.json({ error: (error as Error).message }, { status })
    return NextResponse.json({ error: 'Smazání se nepodařilo.' }, { status: 500 })
  }

  writeAuditLog(payload, {
    source: request,
    action: 'superadmin.force_delete',
    actor: user.id,
    targetCollection: collection,
    targetId: id,
    metadata: { label },
  })
  return NextResponse.json({ deleted: true })
}
