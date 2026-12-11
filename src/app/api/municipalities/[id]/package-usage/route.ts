import { NextResponse } from 'next/server'
import { getPayload } from 'payload'

import config from '@payload-config'
import { canAccessMunicipality } from '@/lib/exports/access'
import { logger, serializeError } from '@/lib/logger'
import { getPackageUsage, packageUsageCsv, type UsagePeriodChoice } from '@/lib/services/package-usage'
import { authUser } from '@/lib/auth/request-user'

/**
 * Who of the obec used how much in a licence year — the obec itself and each organizer's organization:
 * SMS, reads with the AI, e-mails about its events, sources switched on, month by month
 * (lib/services/package-usage). For the obec's admins and the platform's; nobody else sees another's use.
 *
 * GET /api/municipalities/:id/package-usage[?period=previous][&format=csv]
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!/^\d+$/.test(id) || !(await canAccessMunicipality(payload, user, id))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  const url = new URL(request.url)
  const period: UsagePeriodChoice = url.searchParams.get('period') === 'previous' ? 'previous' : 'current'

  try {
    const usage = await getPackageUsage(payload, Number(id), new Date(), period)
    if (url.searchParams.get('format') === 'csv') {
      return new Response(packageUsageCsv(usage), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="lonvita-cerpani-${new Date(usage.periodStart).toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' })}.csv"`,
          'Cache-Control': 'no-store',
        },
      })
    }
    return NextResponse.json(usage)
  } catch (error) {
    logger.error('Package usage failed', {
      event: 'municipality.package_usage_failed',
      municipalityId: id,
      ...serializeError(error),
    })
    return NextResponse.json({ error: 'Čerpání balíčku se nepodařilo načíst.' }, { status: 500 })
  }
}
