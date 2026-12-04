import { NextResponse } from 'next/server'
import { getPayload } from 'payload'

import config from '@payload-config'
import { writeAuditLog } from '@/collections/shared/auditLog'

/**
 * GET /api/auth/passkey — the signed-in account's passkeys, sanitised for the profile screen.
 * DELETE /api/auth/passkey?id=… — remove one. Public keys aren't secret; they're still only ever
 * returned to their owner and never through Payload's generic REST surface (the collection is
 * admin-only).
 */
export async function GET(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: request.headers })
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const result = await payload.find({
    collection: 'webauthn-credentials',
    where: { user: { equals: user.id } },
    depth: 0,
    limit: 100,
    sort: '-lastUsedAt',
    overrideAccess: true,
  })

  return NextResponse.json({
    passkeys: result.docs.map((credential) => ({
      id: String(credential.id),
      deviceLabel: credential.deviceLabel ?? 'Zařízení',
      deviceType: credential.deviceType ?? null,
      backedUp: Boolean(credential.backedUp),
      createdAt: credential.createdAt,
      lastUsedAt: credential.lastUsedAt ?? null,
    })),
  })
}

export async function DELETE(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: request.headers })
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const id = new URL(request.url).searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'Chybí id zařízení.' }, { status: 400 })

  const found = await payload.find({
    collection: 'webauthn-credentials',
    where: { and: [{ id: { equals: id } }, { user: { equals: user.id } }] },
    depth: 0,
    limit: 1,
    overrideAccess: true,
  })
  const credential = found.docs[0]
  if (!credential) return NextResponse.json({ error: 'Zařízení nenalezeno.' }, { status: 404 })

  await payload.delete({
    collection: 'webauthn-credentials',
    id: credential.id,
    overrideAccess: true,
  })

  writeAuditLog(payload, {
    action: 'auth.passkey_removed',
    actor: Number(user.id),
    targetCollection: 'webauthn-credentials',
    targetId: credential.credentialId,
    metadata: { deviceLabel: credential.deviceLabel ?? null },
    source: request,
  })

  return NextResponse.json({ deleted: true })
}
