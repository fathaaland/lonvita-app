// @vitest-environment node
import { getPayload, type Payload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import config from '@/payload.config'

describe('Payload admin panel (/admin) — the platform team only', () => {
  let payload: Payload
  beforeAll(async () => {
    payload = await getPayload({ config: await config })
  })

  const mayOpenPanel = (user: { role: string } | null) => {
    const fn = payload.collections.users.config.access.admin
    expect(fn).toBeTypeOf('function')
    return fn!({ req: { user, payload } } as never)
  }

  it('a platform admin may open it', async () => {
    expect(await mayOpenPanel({ role: 'admin' })).toBe(true)
  })

  it('any other signed-in account may not — Payload would let them by default', async () => {
    expect(await mayOpenPanel({ role: 'user' })).toBe(false)
  })

  it('nor may anyone signed out', async () => {
    expect(await mayOpenPanel(null)).toBe(false)
  })
})
