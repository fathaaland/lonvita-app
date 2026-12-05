import { getPayload, Payload } from 'payload'
import config from '@/payload.config'

import { describe, it, beforeAll, afterAll, expect } from 'vitest'

// Audit 30. 11.: a recipient PATCHing their own notification with {user: victim, link: phishing} moved
// it into the victim's inbox. Over the API only `readAt` is theirs to write.

let payload: Payload
const STAMP = Date.now()
type TestUser = { id: number; email: string; role: string; collection: 'users' }

describe('Notification fields a recipient may write', () => {
  let owner: TestUser
  let victim: TestUser

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    const makeUser = async (name: string) =>
      ({
        ...(await payload.create({
          collection: 'users',
          data: { email: `notif-access-${name}-${STAMP}@test.local`, password: 'test1234', role: 'user' },
          overrideAccess: true,
        })),
        collection: 'users',
      }) as TestUser
    owner = await makeUser('owner')
    victim = await makeUser('victim')
  })

  afterAll(async () => {
    for (const user of [owner, victim]) {
      if (!user) continue
      await payload.delete({ collection: 'notifications', where: { user: { equals: user.id } }, overrideAccess: true })
      await payload.delete({ collection: 'users', id: user.id, overrideAccess: true })
    }
  })

  it('keeps recipient, text and link and lets readAt through', async () => {
    const n = await payload.create({
      collection: 'notifications',
      data: { user: owner.id, title: 'Původní', message: 'Původní', link: '/akce/1' },
      overrideAccess: true,
    })
    const readAt = new Date().toISOString()
    await payload.update({
      collection: 'notifications',
      id: n.id,
      data: { user: victim.id, title: 'Phish', message: 'Phish', link: 'https://evil.example', readAt },
      user: owner as never,
      overrideAccess: false,
    })
    const after = await payload.findByID({ collection: 'notifications', id: n.id, depth: 0, overrideAccess: true })
    expect(after.user).toBe(owner.id)
    expect(after.title).toBe('Původní')
    expect(after.message).toBe('Původní')
    expect(after.link).toBe('/akce/1')
    expect(after.readAt).toBeTruthy()
  })
})
