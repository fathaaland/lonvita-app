import { NextResponse } from 'next/server'
import { getPayload } from 'payload'
import { z } from 'zod'

import config from '@payload-config'
import { parseJsonBody } from '@/lib/api/body'
import { authUser } from '@/lib/auth/request-user'
import { decidePackageOrder, PackageOrderError } from '@/lib/billing/package-orders'
import { logger, serializeError } from '@/lib/logger'

/**
 * The platform confirms (applies at once — the invoice follows) or rejects an obec's order
 * (lib/billing/package-orders). Platform admins only.
 *
 * POST /api/superadmin/package-orders/:id/decide { decision: 'confirm' | 'reject', note? } → { status }
 */
const schema = z.object({ decision: z.enum(['confirm', 'reject']), note: z.string().max(500).nullish() })

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user || user.role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: 'Objednávka neexistuje.' }, { status: 404 })
  const parsed = await parseJsonBody(request, schema, { message: 'Potvrďte, nebo zamítněte objednávku.' })
  if (!parsed.ok) return parsed.response
  try {
    const order = await decidePackageOrder(payload, {
      orderId: Number(id),
      userId: user.id,
      decision: parsed.data.decision,
      note: parsed.data.note,
      source: request,
    })
    return NextResponse.json({ status: order.status })
  } catch (error) {
    if (error instanceof PackageOrderError) return NextResponse.json({ error: error.message }, { status: error.status })
    logger.error('Package order decision failed', {
      event: 'package_orders.decide_failed',
      orderId: id,
      ...serializeError(error),
    })
    return NextResponse.json({ error: 'Objednávku se nepodařilo vyřídit.' }, { status: 500 })
  }
}
