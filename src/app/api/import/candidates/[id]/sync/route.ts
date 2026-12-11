import { NextResponse } from 'next/server'
import { z } from 'zod'
import { parseJsonBody } from '@/lib/api/body'
import { getPayload } from 'payload'

import config from '@payload-config'
import { decisionErrorResponse } from '@/lib/import/routes'
import { applySourceChanges, dismissSyncNotices } from '@/lib/import/sync'
import { authUser } from '@/lib/auth/request-user'

/**
 * What the owner decides about a taken-over event its source changed (lib/import/sync): take the
 * source's version onto the event ("Převzít z webu"), or set the notices aside ("Beru na vědomí").
 *
 * POST /api/import/candidates/:id/sync  { action: 'apply' | 'dismiss' } → { status }
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = await parseJsonBody(request, z.object({ action: z.enum(['apply', 'dismiss']) }), { message: 'Neznámá akce.' })
  if (!parsed.ok) return parsed.response
  const { action } = parsed.data

  try {
    if (action === 'apply') await applySourceChanges(payload, user, id, request)
    else await dismissSyncNotices(payload, user, id)
    return NextResponse.json({ status: action === 'apply' ? 'applied' : 'dismissed' })
  } catch (error) {
    return decisionErrorResponse(error, 'import.sync_decision_failed', { candidateId: id, action })
  }
}
