// @vitest-environment node
import { getPayload, Payload } from 'payload'
import config from '@/payload.config'

import { describe, it, beforeAll, afterAll, expect } from 'vitest'

import { POST as REST_POST } from '@/app/(payload)/api/[...slug]/route'
import { POST as enable } from '@/app/api/auth/mfa/enable/route'
import { POST as setup } from '@/app/api/auth/mfa/setup/route'
import { POST as verify } from '@/app/api/auth/mfa/verify/route'
import { checkSecondFactor, readMfaRow } from '@/lib/auth/admin-mfa'
import { authUser } from '@/lib/auth/request-user'
import { buildPayloadTokenCookie } from '@/lib/auth/session-cookie'
import {
  base32Encode,
  consumeRecoveryCode,
  currentTotpStep,
  decryptTotpSecret,
  encryptTotpSecret,
  hashRecoveryCode,
  mfaChallengeMatches,
  passwordFingerprint,
  readMfaChallenge,
  signMfaChallenge,
  totpCode,
  verifyTotp,
} from '@/lib/auth/totp'

let payload: Payload

const STAMP = Date.now()
const PASSWORD = 'mfa-test-password-1234'

describe('TOTP (lib/auth/totp)', () => {
  // RFC 6238 appendix B, SHA-1 — the last six of the eight digits.
  const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'))

  it('matches the RFC 6238 test vectors', () => {
    expect(totpCode(RFC_SECRET, Math.floor(59 / 30))).toBe('287082')
    expect(totpCode(RFC_SECRET, Math.floor(1111111109 / 30))).toBe('081804')
    expect(totpCode(RFC_SECRET, Math.floor(2000000000 / 30))).toBe('279037')
  })

  it('takes a code one step either way, not two, and never the same step twice', () => {
    const now = 1_700_000_000_000
    const step = currentTotpStep(now)
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), null, now)).toBe(step - 1)
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 1), null, now)).toBe(step + 1)
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 2), null, now)).toBeNull()
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step), step, now)).toBeNull()
    expect(verifyTotp(RFC_SECRET, 'abcdef', null, now)).toBeNull()
  })

  it('keeps the secret encrypted, and a tampered one reads as nothing', () => {
    const stored = encryptTotpSecret(RFC_SECRET)
    expect(stored).not.toContain(RFC_SECRET)
    expect(decryptTotpSecret(stored)).toBe(RFC_SECRET)
    const parts = stored.split('.')
    parts[3] = Buffer.from('tampered').toString('base64url')
    expect(decryptTotpSecret(parts.join('.'))).toBeNull()
  })

  it('spends a recovery code once, however it is typed', () => {
    const hashes = [hashRecoveryCode('abcd-efgh-jkmn'), hashRecoveryCode('pqrs-tuvw-xyz2')]
    const left = consumeRecoveryCode(hashes, ' ABCD EFGH JKMN ')
    expect(left).toEqual([hashes[1]])
    expect(consumeRecoveryCode(left!, 'abcd-efgh-jkmn')).toBeNull()
  })

  it('a challenge is bound to its account, its password and its time', () => {
    const now = Date.now()
    const token = signMfaChallenge(7, 'fp-1', now)
    const read = readMfaChallenge(token, now)!
    expect(read.userId).toBe(7)
    expect(mfaChallengeMatches(read, 'fp-1')).toBe(true)
    expect(mfaChallengeMatches(read, 'fp-2')).toBe(false)
    expect(readMfaChallenge(token, now + 6 * 60 * 1000)).toBeNull()
    expect(mfaChallengeMatches(readMfaChallenge(token.replace(/^7\./, '8.'), now)!, 'fp-1')).toBe(false)
  })
})

describe('Second factor of a platform admin (lib/auth/admin-mfa)', () => {
  let admin: { id: number; email: string }
  let user: { id: number; email: string }

  const roleBehind = async (headers: HeadersInit) => (await authUser(payload, new Headers(headers))).user?.role ?? null
  const tokenOf = (cookie: string) => /payload-token=([^;]+)/.exec(cookie)![1]!
  const cookieFor = async (account: { id: number; email: string }) => `payload-token=${tokenOf(await buildPayloadTokenCookie(payload, account))}`
  const json = (body: unknown, cookie?: string) =>
    new Request('http://localhost/api/auth/mfa', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    })

  /** Turns the factor on through the routes, as the setup page does; answers the secret. */
  const turnOn = async (cookie: string): Promise<{ secret: string; recoveryCodes: string[] }> => {
    const started = await setup(json({}, cookie))
    expect(started.status).toBe(200)
    const { secret, qrSvg } = (await started.json()) as { secret: string; qrSvg: string }
    expect(qrSvg).toContain('<svg')
    const enabled = await enable(json({ code: totpCode(secret, currentTotpStep() - 1) }, cookie))
    expect(enabled.status).toBe(200)
    return { secret, recoveryCodes: ((await enabled.json()) as { recoveryCodes: string[] }).recoveryCodes }
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    admin = (await payload.create({
      collection: 'users',
      data: { email: `mfa-admin-${STAMP}@test.local`, password: PASSWORD, role: 'admin' },
      overrideAccess: true,
    })) as typeof admin
    user = (await payload.create({
      collection: 'users',
      data: { email: `mfa-user-${STAMP}@test.local`, password: PASSWORD, role: 'user' },
      overrideAccess: true,
    })) as typeof user
  })

  afterAll(async () => {
    for (const account of [admin, user]) {
      await payload.delete({ collection: 'users', id: account.id, overrideAccess: true }).catch(() => {})
    }
  })

  it('an admin without the factor signs in but has no platform rights — cookie or header alike', async () => {
    const login = await payload.login({ collection: 'users', data: { email: admin.email, password: PASSWORD } })
    expect(login.token).toBeTruthy()
    expect(await roleBehind({ cookie: `payload-token=${login.token}` })).toBe('user')
    expect(await roleBehind({ authorization: `JWT ${login.token}` })).toBe('user')
    expect(await roleBehind({ authorization: `Bearer ${login.token}` })).toBe('user')
  })

  it('only an admin can set the factor up', async () => {
    const response = await setup(json({}, await cookieFor(user)))
    expect(response.status).toBe(403)
  })

  it('turning it on: platform rights from then on, other sessions ended, secrets never served', async () => {
    const other = await cookieFor(admin)
    const current = await cookieFor(admin)
    const { recoveryCodes } = await turnOn(current)
    expect(recoveryCodes).toHaveLength(10)

    expect(await roleBehind({ cookie: current })).toBe('admin')
    expect(await roleBehind({ cookie: other })).toBeNull()

    const row = await readMfaRow(payload, admin.id)
    expect(row?.totpEnabledAt).toBeTruthy()
    expect(row?.totpPendingSecret).toBeNull()
    expect(JSON.stringify(row?.totpRecoveryCodes)).not.toContain(recoveryCodes[0])

    const served = (await payload.findByID({ collection: 'users', id: admin.id, overrideAccess: true })) as unknown as Record<string, unknown>
    expect(served.totpSecret).toBeUndefined()
    expect(served.totpRecoveryCodes).toBeUndefined()
    expect(served.totpEnabledAt).toBeTruthy()
  })

  it('then the password alone opens no session — the login answers a challenge instead', async () => {
    const sessionsBefore = ((await readMfaRow(payload, admin.id)) as { sessions?: unknown[] }).sessions?.length ?? 0
    const error = await payload
      .login({ collection: 'users', data: { email: admin.email, password: PASSWORD } })
      .then(() => null, (e: unknown) => e as { status?: number; data?: { code?: string; challenge?: string } })
    expect(error?.status).toBe(403)
    expect(error?.data?.code).toBe('mfa_required')
    expect(readMfaChallenge(error?.data?.challenge)?.userId).toBe(admin.id)
    const sessionsAfter = ((await readMfaRow(payload, admin.id)) as { sessions?: unknown[] }).sessions?.length ?? 0
    expect(sessionsAfter).toBe(sessionsBefore)

    // A wrong password still says just that.
    await expect(payload.login({ collection: 'users', data: { email: admin.email, password: 'wrong-password-1234' } })).rejects.toMatchObject({ status: 401 })
    // An ordinary account is unaffected.
    expect((await payload.login({ collection: 'users', data: { email: user.email, password: PASSWORD } })).token).toBeTruthy()
  })

  it('over REST, the login answers the challenge and sets no cookie', async () => {
    const response = await REST_POST(
      new Request('http://localhost/api/users/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: admin.email, password: PASSWORD }),
      }),
      { params: Promise.resolve({ slug: ['users', 'login'] }) },
    )
    expect(response.status).toBe(403)
    const body = (await response.json()) as { errors: { data?: { code?: string; challenge?: string } }[] }
    expect(body.errors[0]?.data?.code).toBe('mfa_required')
    expect(readMfaChallenge(body.errors[0]?.data?.challenge)?.userId).toBe(admin.id)
    expect(response.headers.getSetCookie().some((c) => /payload-token=[^;]/.test(c))).toBe(false)
  })

  it('the second step: a code opens the session, the same code again does not', async () => {
    const row = (await readMfaRow(payload, admin.id))!
    const secret = decryptTotpSecret(row.totpSecret!)!
    const challenge = signMfaChallenge(admin.id, passwordFingerprint(row))
    const code = totpCode(secret, currentTotpStep())

    const ok = await verify(json({ code, challenge }))
    expect(ok.status).toBe(200)
    const cookie = ok.headers.getSetCookie().find((c) => c.startsWith('payload-token='))!
    expect(await roleBehind({ cookie: `payload-token=${tokenOf(cookie)}` })).toBe('admin')

    const replay = await verify(json({ code, challenge }))
    expect(replay.status).toBe(400)
    expect(replay.headers.getSetCookie().some((c) => c.startsWith('payload-token='))).toBe(false)
  })

  it('a forged, foreign or stale challenge is refused before any code is checked', async () => {
    const row = (await readMfaRow(payload, admin.id))!
    const forged = signMfaChallenge(admin.id, 'not-the-password')
    expect((await verify(json({ code: '000000', challenge: forged }))).status).toBe(401)
    expect((await verify(json({ code: '000000', challenge: signMfaChallenge(user.id, passwordFingerprint(row)) }))).status).toBe(401)
    expect((await verify(json({ code: '000000' }))).status).toBe(401)
  })

  it('a recovery code works once', async () => {
    const row = (await readMfaRow(payload, admin.id))!
    const secret = decryptTotpSecret(row.totpSecret!)!
    const { recoveryCodes } = await turnOnAgain(secret)
    const challenge = signMfaChallenge(admin.id, passwordFingerprint((await readMfaRow(payload, admin.id))!))

    const first = await verify(json({ code: recoveryCodes[0], challenge }))
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ usedRecoveryCode: true, recoveryCodesLeft: 9 })
    expect((await verify(json({ code: recoveryCodes[0], challenge }))).status).toBe(400)
  })

  it('wrong codes lock the account like wrong passwords', async () => {
    let row = (await readMfaRow(payload, admin.id))!
    for (let i = 0; i < 5; i++) {
      row = (await readMfaRow(payload, admin.id))!
      const result = await checkSecondFactor(payload, row, '000000')
      expect(result.ok).toBe(false)
    }
    row = (await readMfaRow(payload, admin.id))!
    expect(row.lockUntil && new Date(row.lockUntil).getTime()).toBeGreaterThan(Date.now())
    // Even the right code gets nowhere now.
    const secret = decryptTotpSecret(row.totpSecret!)!
    const right = await checkSecondFactor(payload, row, totpCode(secret, currentTotpStep() + 1))
    expect(right).toEqual({ ok: false, locked: true })
    await payload.db.updateOne({ collection: 'users', id: admin.id, data: { lockUntil: null, loginAttempts: 0 }, returning: false })
  })

  /** A new phone: setup again with a code from the current one. */
  async function turnOnAgain(currentSecret: string): Promise<{ recoveryCodes: string[] }> {
    const row = (await readMfaRow(payload, admin.id))!
    const cookie = `payload-token=${tokenOf(await buildPayloadTokenCookie(payload, admin))}`
    // Without the current code the secret can't be replaced.
    expect((await setup(json({}, cookie))).status).toBe(403)
    const lastStep = Number(row.totpLastStep ?? 0)
    const step = Math.max(currentTotpStep() + 1, lastStep + 1)
    const started = await setup(json({ code: totpCode(currentSecret, step) }, cookie))
    expect(started.status).toBe(200)
    const { secret } = (await started.json()) as { secret: string }
    const enabled = await enable(json({ code: totpCode(secret, currentTotpStep()) }, cookie))
    expect(enabled.status).toBe(200)
    return (await enabled.json()) as { recoveryCodes: string[] }
  }
})
