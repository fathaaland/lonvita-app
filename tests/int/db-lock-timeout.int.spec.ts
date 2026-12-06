// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { isLockTimeout } from '@/lib/db-lock'

describe('A lock that ran out of time (lock_timeout)', () => {
  it('is recognised by its SQLSTATE, also when Drizzle wraps the driver error', () => {
    expect(isLockTimeout({ code: '55P03' })).toBe(true)
    expect(isLockTimeout(new Error('Failed query', { cause: { code: '55P03' } }))).toBe(true)
  })

  it('other database errors are not', () => {
    expect(isLockTimeout({ code: '57014' })).toBe(false)
    expect(isLockTimeout(new Error('connection refused'))).toBe(false)
    expect(isLockTimeout(undefined)).toBe(false)
  })
})
