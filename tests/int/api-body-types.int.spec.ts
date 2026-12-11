// @vitest-environment node
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import { POST as forgotPassword } from '@/app/api/auth/forgot-password/route'
import { POST as register } from '@/app/api/auth/register/route'
import { POST as resetPassword } from '@/app/api/auth/reset-password/route'
import config from '@/payload.config'

const post = (path: string, body: unknown) =>
  new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

/**
 * A body of the wrong shape used to reach the route through a cast — `fullName: 123` then hit
 * `.trim()` and answered 500. Now each one is a 400 with the route's own text and `code`.
 */
describe('Unauthenticated routes refuse a body of the wrong types (lib/api/body)', () => {
  beforeAll(async () => {
    await getPayload({ config: await config })
  })

  it('registration with a number for a name', async () => {
    const response = await register(
      post('/api/auth/register', {
        email: `types-${Date.now()}@test.local`,
        password: 'test1234',
        passwordConfirm: 'test1234',
        fullName: 123,
        noMunicipality: true,
        consentAccepted: true,
        ageConfirmed: true,
      }),
    )
    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('invalid_body')
  })

  it('registration with a body that is not JSON', async () => {
    const response = await register(post('/api/auth/register', '{"email":'))
    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('invalid_json')
  })

  it('a password reset requested for an object instead of an address', async () => {
    const response = await forgotPassword(post('/api/auth/forgot-password', { email: { $ne: '' } }))
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Email is required.', code: 'invalid_body' })
  })

  it('a new password sent with a token that is not a string', async () => {
    const response = await resetPassword(post('/api/auth/reset-password', { token: ['a'], password: 'test1234' }))
    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('invalid_body')
  })
})
