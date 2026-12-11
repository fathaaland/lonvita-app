import { NextResponse } from 'next/server'
import { getPayload } from 'payload'
import { z } from 'zod'

import config from '@payload-config'
import { parseJsonBody } from '@/lib/api/body'
import { authUser } from '@/lib/auth/request-user'
import { getBillingCatalog, PACKAGE_KEYS } from '@/lib/billing/catalog'
import { listPackageOrders, orderOffersFor, PackageOrderError, requestPackageOrder } from '@/lib/billing/package-orders'
import { canAccessMunicipality } from '@/lib/exports/access'
import { logger, serializeError } from '@/lib/logger'
import { consumeRateLimit } from '@/lib/security/rate-limit'

/**
 * Buying more within the licence year (lib/billing/package-orders) — for the obec's admins and the
 * platform's; an organizer asks the obec.
 *
 * GET  /api/municipalities/:id/package-orders → { offers, orders }
 * POST /api/municipalities/:id/package-orders { service, kind, toPackage? } → { order }
 */
async function authorize(request: Request, id: string) {
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  if (!/^\d+$/.test(id) || !(await canAccessMunicipality(payload, user, id))) {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  }
  return { payload, user, municipalityId: Number(id) }
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await authorize(request, (await context.params).id)
  if ('error' in auth) return auth.error
  const { payload, municipalityId } = auth
  try {
    const [obec, catalog, orders] = await Promise.all([
      payload.findByID({
        collection: 'municipalities',
        id: municipalityId,
        depth: 0,
        overrideAccess: true,
        select: { smsEnabled: true, smsPackage: true, importAiEnabled: true, scrapingPackage: true, billingStatus: true },
      }),
      getBillingCatalog(payload),
      listPackageOrders(payload, municipalityId),
    ])
    return NextResponse.json({ offers: orderOffersFor(obec, catalog), orders })
  } catch (error) {
    logger.error('Package orders failed', { event: 'package_orders.list_failed', municipalityId, ...serializeError(error) })
    return NextResponse.json({ error: 'Objednávky se nepodařilo načíst.' }, { status: 500 })
  }
}

const orderSchema = z.object({
  service: z.enum(['sms', 'scraping']),
  kind: z.enum(['upgrade', 'runs_topup']),
  toPackage: z.enum(PACKAGE_KEYS).nullish(),
})

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await authorize(request, (await context.params).id)
  if ('error' in auth) return auth.error
  const { payload, user, municipalityId } = auth

  const limit = await consumeRateLimit({
    namespace: 'package-order',
    identifier: String(municipalityId),
    max: 10,
    windowSeconds: 24 * 60 * 60,
  })
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Obec dnes poslala objednávek už hodně — zkuste to prosím zítra.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfter) } },
    )
  }
  const parsed = await parseJsonBody(request, orderSchema, { message: 'Vyberte, co chcete objednat.' })
  if (!parsed.ok) return parsed.response

  try {
    const order = await requestPackageOrder(payload, {
      municipalityId,
      userId: user.id,
      ...parsed.data,
      source: request,
    })
    return NextResponse.json({ order: { id: order.id, status: order.status } }, { status: 201 })
  } catch (error) {
    if (error instanceof PackageOrderError) return NextResponse.json({ error: error.message }, { status: error.status })
    logger.error('Package order failed', { event: 'package_orders.request_failed', municipalityId, ...serializeError(error) })
    return NextResponse.json({ error: 'Objednávku se nepodařilo odeslat.' }, { status: 500 })
  }
}
