// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { allowedOrigins, isCrossSiteWrite } from '@/lib/security/cross-site'

const APP = 'https://lonvita.cz'
const origins = allowedOrigins(`${APP}/`)
const withCookie = (extra: Record<string, string> = {}) => new Headers({ cookie: 'payload-token=abc; other=1', ...extra })

describe('Cross-site writes with the session cookie (lib/security/cross-site — proxy)', () => {
  it("the app's own page writing to its API passes", () => {
    expect(isCrossSiteWrite('POST', '/api/events/1/message', withCookie({ 'sec-fetch-site': 'same-origin', origin: APP }), origins)).toBe(false)
  })

  it("another site's page posting with the user's cookie is refused — by Sec-Fetch-Site, or by Origin from an older browser", () => {
    expect(isCrossSiteWrite('POST', '/api/account/delete', withCookie({ 'sec-fetch-site': 'cross-site' }), origins)).toBe(true)
    expect(isCrossSiteWrite('DELETE', '/api/registrations/5', withCookie({ origin: 'https://evil.example' }), origins)).toBe(true)
  })

  it('a cross-site navigation keeps its session — a link in an e-mail, the return from Google', () => {
    expect(isCrossSiteWrite('GET', '/api/auth/google/callback', withCookie({ 'sec-fetch-site': 'cross-site' }), origins)).toBe(false)
  })

  it('no cookie, or a client that sends neither header (a script, a load test), is not what CSRF looks like', () => {
    expect(isCrossSiteWrite('POST', '/api/users/login', new Headers({ 'sec-fetch-site': 'cross-site' }), origins)).toBe(false)
    expect(isCrossSiteWrite('POST', '/api/log', withCookie(), origins)).toBe(false)
  })

  it('pages outside /api are left alone', () => {
    expect(isCrossSiteWrite('POST', '/auth', withCookie({ 'sec-fetch-site': 'cross-site' }), origins)).toBe(false)
  })
})
