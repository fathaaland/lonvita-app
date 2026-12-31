import { NextResponse } from 'next/server'
import { z } from 'zod'
import { parseJsonBody } from '@/lib/api/body'
import { getPayload } from 'payload'

import config from '@payload-config'
import { sendEmailVerificationCode } from '@/lib/auth/email-verification'
import { TERMS_VERSION } from '@/lib/legal'
import { logger, serializeError } from '@/lib/logger'
import { correlationIdFromHeaders } from '@/lib/logger/correlation'
import { getClientIp } from '@/lib/security/rate-limit'
import { TURNSTILE_REQUIRED_MESSAGE, verifyTurnstile } from '@/lib/security/turnstile'
import { isValidEmail, isValidPassword } from '@/lib/validation'

/** The wording of the form's other two checkboxes (15+, marketing); the terms have their own version. */
const CONSENT_VERSION = '1.0'

/** The form's shape — types and lengths; what the values must be is `validate` below. */
const registerBodySchema = z.object({
  email: z.string().max(254).optional(),
  password: z.string().max(1024).optional(),
  passwordConfirm: z.string().max(1024).optional(),
  fullName: z.string().max(200).optional(),
  /** Picked on the map; omitted/null together with `noMunicipality: true` ("bez obce"). */
  municipality: z.union([z.string().max(20), z.number()]).nullish(),
  noMunicipality: z.boolean().optional(),
  consentAccepted: z.boolean().optional(),
  /** "Je mi alespoň 15 let" — required, recorded as an `age_15_plus` row in Consents. */
  ageConfirmed: z.boolean().optional(),
  marketingConsent: z.boolean().optional(),
  turnstileToken: z.string().max(4096).nullish(),
})
type RegisterBody = z.infer<typeof registerBodySchema>

const validate = (body: RegisterBody): string | null => {
  if (!isValidEmail(body.email)) {
    return 'Please provide a valid email address.'
  }
  if (!isValidPassword(body.password)) {
    return 'Password must be 8 to 128 characters long.'
  }
  if (body.password !== body.passwordConfirm) {
    return 'Passwords do not match.'
  }
  if (!body.fullName || body.fullName.trim().length < 2) {
    return 'Please provide your full name.'
  }
  if (!body.municipality && !body.noMunicipality) {
    return 'Please choose your municipality.'
  }
  if (!body.consentAccepted) {
    return 'You must agree to the terms to create an account.'
  }
  if (body.ageConfirmed !== true) {
    return 'You must confirm you are at least 15 years old.'
  }
  return null
}

export async function POST(request: Request) {
  const parsed = await parseJsonBody(request, registerBodySchema, { message: 'Please fill in the registration form.' })
  if (!parsed.ok) return parsed.response
  const body = parsed.data
  const validationError = validate(body)
  if (validationError) {
    logger.info('Registration rejected', {
      event: 'auth.registration_rejected',
      reason: validationError,
      correlationId: correlationIdFromHeaders(request.headers),
    })
    return NextResponse.json({ error: validationError }, { status: 400 })
  }

  if ((await verifyTurnstile(body.turnstileToken, getClientIp(request.headers), 'register')) === 'failed') {
    return NextResponse.json({ error: TURNSTILE_REQUIRED_MESSAGE }, { status: 428 })
  }

  const email = body.email!.toLowerCase()
  const { password, fullName } = body as Required<Pick<RegisterBody, 'password' | 'fullName'>>
  // "Bez obce" — the user's town doesn't use Lonvita (yet); they see events from every obec.
  const municipality = body.municipality ? Number(body.municipality) : null
  const marketingConsent = Boolean(body.marketingConsent)

  const payload = await getPayload({ config })

  let createdPayloadUserId: number | null = null

  try {
    const existing = await payload.find({
      collection: 'users',
      where: { email: { equals: email } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    })
    if (existing.docs[0]) {
      // Never touch an existing account from here: attaching a profile and consents to it would
      // let a stranger plant their own profile under somebody's (e.g. Google-only) account. The
      // answer is the same as for a fresh registration, so it doesn't reveal the address exists.
      logger.info('Registration rejected', {
        event: 'auth.registration_rejected',
        reason: 'email_taken',
        userId: existing.docs[0].id,
        correlationId: correlationIdFromHeaders(request.headers),
      })
      return NextResponse.json({ redirectTo: '/auth?registered=true' }, { status: 201 })
    }

    // A concurrent registration of the same address loses on the unique index and fails here.
    const payloadUser = await payload.create({
      collection: 'users',
      // Payload is the only place a password lives, so this is the hash the user will log in against.
      data: { email, password, role: 'user' },
      overrideAccess: true,
    })
    createdPayloadUserId = payloadUser.id

    await payload.create({
      collection: 'profiles',
      data: {
        user: payloadUser.id,
        fullName,
        municipality,
      },
      overrideAccess: true,
    })

    const grantedAt = new Date().toISOString()
    await payload.create({
      collection: 'consents',
      data: { user: payloadUser.id, type: 'platform_terms', version: TERMS_VERSION, grantedAt },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'consents',
      data: { user: payloadUser.id, type: 'age_15_plus', version: CONSENT_VERSION, grantedAt },
      overrideAccess: true,
    })
    if (marketingConsent) {
      await payload.create({
        collection: 'consents',
        data: { user: payloadUser.id, type: 'marketing', version: CONSENT_VERSION, grantedAt },
        overrideAccess: true,
      })
    }

    // The code onboarding asks for first. Not fatal: the account is complete without it, and
    // onboarding offers "Poslat nový kód".
    await sendEmailVerificationCode(payload, payloadUser).catch((error) => {
      logger.error('Email verification code not sent', {
        event: 'auth.email_verification_send_failed',
        userId: payloadUser.id,
        stage: 'registration',
        ...serializeError(error),
        correlationId: correlationIdFromHeaders(request.headers),
      })
    })

    logger.audit('Registration succeeded', {
      event: 'auth.registration_succeeded',
      userId: payloadUser.id,
      userEmail: payloadUser.email,
      municipality: municipality ?? null,
      marketingConsent: Boolean(marketingConsent),
      correlationId: correlationIdFromHeaders(request.headers),
    })

    return NextResponse.json({ redirectTo: '/auth?registered=true' }, { status: 201 })
  } catch (error) {
    // A half-finished registration is the worst outcome here (an account with no roles or
    // consents), so the log has to say whether the rollback below actually ran.
    logger.error('Registration failed', {
      event: 'auth.registration_failed',
      rollbackUserId: createdPayloadUserId ?? null,
      ...serializeError(error),
      correlationId: correlationIdFromHeaders(request.headers),
    })

    if (createdPayloadUserId) {
      await payload.delete({ collection: 'users', id: createdPayloadUserId, overrideAccess: true }).catch((rollbackError) => {
        logger.error('Registration rollback failed', {
          event: 'auth.registration_rollback_failed',
          userId: createdPayloadUserId,
          ...serializeError(rollbackError),
          correlationId: correlationIdFromHeaders(request.headers),
        })
      })
    }
    return NextResponse.json({ error: 'Registration failed. Please try again.' }, { status: 500 })
  }
}
