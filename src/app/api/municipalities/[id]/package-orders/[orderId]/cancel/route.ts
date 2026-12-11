import { NextResponse } from 'next/server'
import { getPayload } from 'payload'

import config from '@payload-config'
import { authUser } from '@/lib/auth/request-user'
import { cancelPackageOrder, PackageOrderError } from '@/lib/billing/package-orders'
import { canAccessMunicipality } from '@/lib/exports/access'
import { logger, serializeError } from '@/lib/logger'

/**
 * The obec's admin takes back an order the platform hasn't decided yet.
 *
 * POST /api/municipalities/:id/package-orders/:orderId/cancel → { cancelled: true }
 */
export async function POST(request: Request, context: { params: Promise<{ id: string; orderId: string }> }) {
  const { id, orderId } = await context.params
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!/^\d+$/.test(id) || !/^\d+$/.test(orderId) || !(await canAccessMunicipality(payload, user, id))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  try {
    await cancelPackageOrder(payload, { orderId: Number(orderId), municipalityId: Number(id), userId: user.id, source: request })
    return NextResponse.json({ cancelled: true })
  } catch (error) {
    if (error instanceof PackageOrderError) return NextResponse.json({ error: error.message }, { status: error.status })
    logger.error('Package order cancel failed', { event: 'package_orders.cancel_failed', orderId, ...serializeError(error) })
    return NextResponse.json({ error: 'Objednávku se nepodařilo zrušit.' }, { status: 500 })
  }
}
