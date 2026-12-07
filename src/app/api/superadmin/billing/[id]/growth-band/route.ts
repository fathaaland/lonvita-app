import { NextResponse } from 'next/server'
import { getPayload } from 'payload'

import config from '@payload-config'
import { decideGrowthBand } from '@/lib/billing/licence-tier'
import { logger, serializeError } from '@/lib/logger'
import { authUser } from '@/lib/auth/request-user'

/**
 * A superadmin approves or rejects a proposed raise of the obec's growth band — only then is the
 * obec told and billed by it (lib/billing/licence-tier).
 *
 * POST /api/superadmin/billing/:id/growth-band { decision: 'approve' | 'reject' }
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user || user.role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const municipalityId = Number(id)
  if (!Number.isInteger(municipalityId) || municipalityId <= 0) {
    return NextResponse.json({ error: 'Neplatná obec.' }, { status: 400 })
  }
  const body = (await request.json().catch(() => null)) as { decision?: unknown } | null
  const decision = body?.decision
  if (decision !== 'approve' && decision !== 'reject') {
    return NextResponse.json({ error: 'Rozhodnutí musí být approve nebo reject.' }, { status: 400 })
  }

  try {
    const result = await decideGrowthBand(payload, municipalityId, decision, Number(user.id))
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 409 })
    return NextResponse.json({ ok: true })
  } catch (error) {
    logger.error('Growth band decision failed', { event: 'billing.growth_band_decision_failed', municipalityId, ...serializeError(error) })
    return NextResponse.json({ error: 'Rozhodnutí se nepodařilo uložit.' }, { status: 500 })
  }
}
