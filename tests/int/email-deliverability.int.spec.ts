// @vitest-environment node
import { createHmac } from 'node:crypto'

import { getPayload, type Payload } from 'payload'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { POST } from '@/app/api/webhooks/resend/route'
import { deliverabilityChangeOf } from '@/lib/email/deliverability'
import config from '@/payload.config'

// Resend reports an address it no longer delivers to; the account carries it and the app says so.

const KEY = Buffer.from('a-test-signing-key-of-32-bytes!!')
const STAMP = Date.now()
const EMAIL = `deliverability-${STAMP}@test.local`

const at = (minutes: number) => new Date(STAMP + minutes * 60_000).toISOString()
const added = (email: string, origin = 'bounce', created_at = at(0)) => ({
  type: 'suppression.added',
  created_at,
  data: { id: 's1', email, origin, source_id: null, created_at },
})
const removed = (email: string, created_at: string) => ({ ...added(email, 'bounce', created_at), type: 'suppression.removed' })
const suppressed = (to: string[]) => ({
  type: 'email.suppressed',
  created_at: at(0),
  data: { email_id: 'e1', created_at: at(0), from: 'a@test.local', to, subject: 'x', suppressed: { message: '', type: '' } },
})

const send = (event: unknown, { key = KEY, sentAt = Date.now() }: { key?: Buffer; sentAt?: number } = {}) => {
  const body = JSON.stringify(event)
  const timestamp = String(Math.floor(sentAt / 1000))
  const signature = createHmac('sha256', key).update(`msg_1.${timestamp}.${body}`).digest('base64')
  return POST(
    new Request('http://localhost/api/webhooks/resend', {
      method: 'POST',
      headers: { 'svix-id': 'msg_1', 'svix-timestamp': timestamp, 'svix-signature': `v1,${signature}` },
      body,
    }),
  )
}

describe('Undeliverable addresses reported by Resend', () => {
  let payload: Payload
  let userId: number
  const since = async () =>
    (await payload.findByID({ collection: 'users', id: userId, depth: 0, overrideAccess: true })).emailUndeliverableAt ?? null

  beforeAll(async () => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', `whsec_${KEY.toString('base64')}`)
    payload = await getPayload({ config: await config })
    userId = (
      await payload.create({
        collection: 'users',
        data: { email: EMAIL, password: 'test12345678', role: 'user' },
        overrideAccess: true,
      })
    ).id
  }, 120_000)

  beforeEach(async () => {
    await payload.db.updateOne({ collection: 'users', id: userId, data: { emailUndeliverableAt: null } })
  })

  afterAll(async () => {
    await payload.delete({ collection: 'users', id: userId, overrideAccess: true }).catch(() => {})
    vi.unstubAllEnvs()
  })

  it('marks the account, whatever the case of the address, and keeps the first time', async () => {
    expect((await send(added(EMAIL.toUpperCase()))).status).toBe(200)
    expect(await since()).toBe(at(0))
    await send(added(EMAIL, 'bounce', at(5)))
    expect(await since()).toBe(at(0))
  })

  it('marks an address that was on the list already, but not when the e-mail had more recipients', async () => {
    await send(suppressed([EMAIL, 'other@test.local']))
    expect(await since()).toBeNull()
    await send(suppressed([EMAIL]))
    expect(await since()).toBe(at(0))
  })

  it('clears it once removed from the list, not by a removal older than the refusal', async () => {
    await send(added(EMAIL))
    await send(removed(EMAIL, at(-5)))
    expect(await since()).toBe(at(0))
    await send(removed(EMAIL, at(5)))
    expect(await since()).toBeNull()
  })

  it('a spam complaint also ends the newsletter', async () => {
    const consent = await payload.create({
      collection: 'consents',
      data: { user: userId, type: 'marketing', version: 'test', grantedAt: at(-60) } as never,
      overrideAccess: true,
    })
    await send(added(EMAIL, 'bounce'))
    const read = () => payload.findByID({ collection: 'consents', id: consent.id, depth: 0, overrideAccess: true })
    expect((await read()).revokedAt ?? null).toBeNull()
    await send(added(EMAIL, 'complaint'))
    expect((await read()).revokedAt).toBeTruthy()
  })

  it('a corrected address starts clean', async () => {
    await send(added(EMAIL))
    await payload.update({ collection: 'users', id: userId, data: { email: `new-${EMAIL}` }, overrideAccess: true })
    expect(await since()).toBeNull()
    await payload.update({ collection: 'users', id: userId, data: { email: EMAIL }, overrideAccess: true })
  })

  it('refuses a wrong signature and an old one, and changes nothing', async () => {
    expect((await send(added(EMAIL), { key: Buffer.from('somebody-else-s-signing-key-32b!') })).status).toBe(401)
    expect((await send(added(EMAIL), { sentAt: Date.now() - 10 * 60_000 })).status).toBe(401)
    expect(await since()).toBeNull()
  })

  it('accepts an unknown address and an event it has no use for', async () => {
    expect((await send(added('nobody@test.local'))).status).toBe(200)
    expect((await send({ ...suppressed([EMAIL]), type: 'email.delivered' })).status).toBe(200)
    expect(deliverabilityChangeOf({ ...suppressed([EMAIL]), type: 'email.delivered' } as never)).toBeNull()
    expect(await since()).toBeNull()
  })

  it('asks Resend to come back while the secret is missing', async () => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', '')
    expect((await send(added(EMAIL))).status).toBe(503)
    vi.stubEnv('RESEND_WEBHOOK_SECRET', `whsec_${KEY.toString('base64')}`)
  })
})
