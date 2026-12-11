import { NextResponse } from 'next/server'
import { z } from 'zod'
import { parseJsonBody } from '@/lib/api/body'
import { getPayload } from 'payload'

import config from '@payload-config'
import { writeAuditLog } from '@/collections/shared/auditLog'
import { logger, serializeError } from '@/lib/logger'
import { correlationIdFromHeaders } from '@/lib/logger/correlation'
import { INVALID_PHONE_MESSAGE, PHONE_TAKEN_MESSAGE, toE164 } from '@/lib/phone'
import { isPhoneTaken } from '@/collections/Profiles'
import { isValidEmail, isValidPassword } from '@/lib/validation'
import { authUser } from '@/lib/auth/request-user'

const GENDERS = ['zena', 'muz', 'jine', 'neuvedeno'] as const

/** The form's shape — types and lengths; what the values must be is checked in POST. */
const createUserBodySchema = z.object({
  email: z.string().max(254).optional(),
  password: z.string().max(1024).optional(),
  fullName: z.string().max(200).optional(),
  /** null = "bez obce" (sees events from every municipality). */
  municipality: z.union([z.number(), z.string().max(20)]).nullish(),
  dateOfBirth: z.string().max(40).nullish(),
  gender: z.enum(GENDERS, { message: 'Neplatné pohlaví.' }).optional(),
  phone: z.string().max(40).nullish(),
  interests: z.array(z.union([z.number(), z.string().max(20)])).max(100).optional(),
})

/** Lets a platform superadmin provision an account directly (no self-service registration
 * flow). Collects the same data a self-signup gives across registration + onboarding (home obec
 * or "bez obce", date of birth, gender, phone, interests), so the account is complete and its
 * onboarding is marked done up front. */
export async function POST(request: Request) {
  const payload = await getPayload({ config })

  const { user: actor } = await authUser(payload, request.headers)
  if (!actor || actor.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const parsed = await parseJsonBody(request, createUserBodySchema, { message: 'Neplatné údaje účtu.' })
  if (!parsed.ok) return parsed.response
  const body = parsed.data
  const email = body.email?.trim().toLowerCase()
  const fullName = body.fullName?.trim()
  const rawPhone = body.phone?.trim() || null
  const phone = rawPhone ? toE164(rawPhone) : null
  const municipality = body.municipality ? Number(body.municipality) : null

  if (!isValidEmail(email)) {
    return NextResponse.json({ error: 'Zadejte platný e-mail.' }, { status: 400 })
  }
  if (!isValidPassword(body.password)) {
    return NextResponse.json({ error: 'Heslo musí mít 8 až 128 znaků.' }, { status: 400 })
  }
  if (!fullName || fullName.length < 2) {
    return NextResponse.json({ error: 'Zadejte celé jméno.' }, { status: 400 })
  }
  if (rawPhone && !phone) {
    return NextResponse.json({ error: INVALID_PHONE_MESSAGE }, { status: 400 })
  }
  // Asked before the account exists — the profile's own check would only fail after the user row.
  if (phone && (await isPhoneTaken(payload, phone))) {
    return NextResponse.json({ error: PHONE_TAKEN_MESSAGE }, { status: 400 })
  }
  if (body.dateOfBirth && Number.isNaN(new Date(body.dateOfBirth).getTime())) {
    return NextResponse.json({ error: 'Neplatné datum narození.' }, { status: 400 })
  }

  let createdUserId: number | null = null
  try {
    const newUser = await payload.create({
      collection: 'users',
      data: { email, password: body.password, role: 'user' },
      overrideAccess: true,
    })
    createdUserId = newUser.id

    await payload.create({
      collection: 'profiles',
      data: {
        user: newUser.id,
        fullName,
        municipality,
        dateOfBirth: body.dateOfBirth || null,
        gender: body.gender ?? 'neuvedeno',
        phone,
        interests: (body.interests ?? []).map(Number).filter(Number.isInteger),
        // Done when the superadmin filled in what onboarding requires; otherwise the user completes
        // the missing bits on first login (onboarding is prefilled with what's already here).
        onboardingCompleted: Boolean(body.dateOfBirth && phone),
      },
      overrideAccess: true,
    })

    // An account created by staff on somebody else's behalf is exactly the kind of privileged
    // action an audit trail exists for.
    // Account management by a privileged user (vyhláška č. 409/2025 Sb. § 22 odst. 3) — in the audit
    // log and so in its write-once copy; the log line below is diagnostics only.
    writeAuditLog(payload, {
      action: 'users.create-by-admin',
      actor: Number(actor.id),
      targetCollection: 'users',
      targetId: newUser.id,
      metadata: { municipality: body.municipality ?? null },
      source: request,
    })
    logger.info('Superadmin created a user', {
      event: 'admin.user_created',
      userId: newUser.id,
      userEmail: newUser.email,
      correlationId: correlationIdFromHeaders(request.headers),
    })

    return NextResponse.json({ id: newUser.id, email: newUser.email }, { status: 201 })
  } catch (error) {
    logger.error('Superadmin user creation failed', {
      event: 'admin.user_creation_failed',
      rollbackUserId: createdUserId ?? null,
      ...serializeError(error),
      correlationId: correlationIdFromHeaders(request.headers),
    })
    // Don't leave a half-created account (user without a profile) behind.
    if (createdUserId) {
      await payload.delete({ collection: 'users', id: createdUserId, overrideAccess: true }).catch(() => {})
    }
    return NextResponse.json({ error: 'Nepodařilo se vytvořit uživatele — e-mail už možná existuje.' }, { status: 500 })
  }
}
