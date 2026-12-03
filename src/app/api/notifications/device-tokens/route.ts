import { NextResponse } from 'next/server'
import { getPayload } from 'payload'

import config from '@payload-config'

type RegisterBody = {
  token?: string
  platform?: 'ios' | 'android'
  appVersion?: string
}

/**
 * POST /api/notifications/device-tokens
 * Body: { token, platform, appVersion? }
 *
 * The app calls this after the person allows notifications (and again on every launch, so a token
 * that rotated is refreshed). One token belongs to exactly one account; signing in as somebody
 * else on the same phone reassigns it, which is what the person expects.
 */
export async function POST(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: request.headers })
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await request.json().catch(() => ({}))) as RegisterBody
  const token = body.token?.trim()
  if (!token || !body.platform || !['ios', 'android'].includes(body.platform)) {
    return NextResponse.json({ error: 'Chybí token nebo platforma.' }, { status: 400 })
  }

  const now = new Date().toISOString()
  const existing = await payload.find({
    collection: 'device-tokens',
    where: { token: { equals: token } },
    depth: 0,
    limit: 1,
    overrideAccess: true,
  })

  if (existing.docs[0]) {
    await payload.update({
      collection: 'device-tokens',
      id: existing.docs[0].id,
      data: {
        user: user.id,
        platform: body.platform,
        appVersion: body.appVersion?.slice(0, 40) ?? null,
        lastSeenAt: now,
        revokedAt: null,
      },
      overrideAccess: true,
    })
  } else {
    await payload.create({
      collection: 'device-tokens',
      data: {
        user: user.id,
        platform: body.platform,
        token,
        appVersion: body.appVersion?.slice(0, 40) ?? null,
        lastSeenAt: now,
      },
      overrideAccess: true,
    })
  }

  return NextResponse.json({ registered: true })
}

/**
 * DELETE /api/notifications/device-tokens?token=…
 * Called on sign-out. The row stays (revoked) so a late ticket can still be attributed; a later
 * sign-in with the same token clears `revokedAt` again.
 */
export async function DELETE(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: request.headers })
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const token = new URL(request.url).searchParams.get('token')?.trim()
  if (!token) return NextResponse.json({ error: 'Chybí token.' }, { status: 400 })

  await payload.update({
    collection: 'device-tokens',
    where: { and: [{ token: { equals: token } }, { user: { equals: user.id } }] },
    data: { revokedAt: new Date().toISOString() },
    overrideAccess: true,
  })

  return NextResponse.json({ revoked: true })
}
