// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { isMeteredWrite, normalizeRateLimitPath, sessionTokenFromCookies } from '@/lib/security/rate-limit'

describe('Which requests count against the write limit', () => {
  it('every write under /api, Payload collections and our own routes alike', () => {
    expect(isMeteredWrite('POST', '/api/registrations')).toBe(true)
    expect(isMeteredWrite('PATCH', '/api/events/12')).toBe(true)
    expect(isMeteredWrite('delete', '/api/notifications/3')).toBe(true)
    expect(isMeteredWrite('POST', '/api/events/12/message')).toBe(true)
  })

  it('no reads, nothing outside /api, and not the crash reports (limited on their own)', () => {
    expect(isMeteredWrite('GET', '/api/events/upcoming')).toBe(false)
    expect(isMeteredWrite('HEAD', '/api/health')).toBe(false)
    expect(isMeteredWrite('POST', '/akce/12')).toBe(false)
    expect(isMeteredWrite('POST', '/api/log')).toBe(false)
  })

  it('a disguised path is still metered once normalized', () => {
    expect(isMeteredWrite('POST', normalizeRateLimitPath('//API/Registrations/'))).toBe(true)
  })
})

describe('The session a write is metered under', () => {
  it('is the payload-token cookie', () => {
    expect(sessionTokenFromCookies('theme=dark; payload-token=abc.def.ghi; other=1')).toBe('abc.def.ghi')
    expect(sessionTokenFromCookies('payload-token=xyz')).toBe('xyz')
  })

  it('none without the cookie, and not a cookie that merely ends the same way', () => {
    expect(sessionTokenFromCookies(null)).toBeNull()
    expect(sessionTokenFromCookies('theme=dark')).toBeNull()
    expect(sessionTokenFromCookies('my-payload-token=abc')).toBeNull()
  })
})
