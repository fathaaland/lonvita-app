import { randomBytes } from 'node:crypto'

import type {
  CollectionAfterChangeHook,
  CollectionAfterOperationHook,
  CollectionBeforeChangeHook,
  CollectionBeforeDeleteHook,
  CollectionBeforeLoginHook,
  CollectionBeforeOperationHook,
  CollectionBeforeValidateHook,
  CollectionConfig,
  CollectionSlug,
} from 'payload'
import { APIError } from 'payload'

import { writeAuditLog } from './shared/auditLog'
import { deleteNotificationsAbout } from './shared/notify'

import { logForgotPasswordIssued, logLoginSuccess, logLogout } from '@/lib/logger/auth-logger'
import { getClientIp } from '@/lib/security/rate-limit'
import {
  isTurnstileEnabled,
  LOGIN_FAILURES_BEFORE_CAPTCHA,
  loginFailuresOf,
  TURNSTILE_REQUIRED_MESSAGE,
  verifyTurnstile,
} from '@/lib/security/turnstile'

import { payloadTokenJwtStrategy } from './auth/strategies/payload-token-jwt'
import { requireAdminSecondFactor } from '@/lib/auth/admin-mfa'
import { isForceDelete } from './shared/forceDelete'

// An account created by a Google sign-in has no password of its own, but Payload's `auth`
// system still requires a hashable one to exist — so generate a random one nobody will ever
// know or use. Those accounts sign in through the OAuth callback, never through this hash.
const setGeneratedPasswordIfMissing: CollectionBeforeValidateHook = ({ data, operation }) => {
  if (operation !== 'create') return data

  const userData = (data ?? {}) as Record<string, unknown>

  if (typeof userData.password === 'string' && userData.password.length > 0) {
    return userData
  }

  return {
    ...userData,
    password: randomBytes(32).toString('hex'),
  }
}

/**
 * The platform role is not something any API caller may hand out — not even a superadmin
 * granting it to someone else. `role` is locked by the field's own `access.update` below, which
 * is what actually enforces it; Payload drops the field silently there, though, so this runs
 * first (beforeOperation precedes every field pass) purely to answer with a real error instead
 * of a 200 that quietly changed nothing.
 *
 * Mirrors field access exactly, so neither is stricter than the other: only when access control
 * is being applied at all (`overrideAccess: false`, i.e. every request through the REST API).
 * Seeds and scripts on the Local API stay the one way to grant the role.
 */
/**
 * Turnstile on the sign-in (lib/security/turnstile): the app's login form always sends a token, and
 * it's checked whenever one comes. Without one — the Payload admin's own login form can't show the
 * widget — the login goes ahead only until the address has a few failed attempts behind it; from
 * then on credential stuffing has to get past Cloudflare for every guess. Local API logins (the
 * server's own) aren't gated.
 */
const requireLoginCaptcha: CollectionBeforeOperationHook = async ({ args, operation, req }) => {
  if (req.payloadAPI !== 'REST' || !isTurnstileEnabled()) return args
  // Payload's own /api/users/forgot-password sits next to ours (/api/auth/forgot-password, which
  // checks Turnstile itself) — without this it would send reset e-mails to anybody, captcha-free.
  if (operation === 'forgotPassword') {
    const token = (req.data as { turnstileToken?: unknown } | undefined)?.turnstileToken
    if ((await verifyTurnstile(token, getClientIp(req.headers), 'login')) === 'failed') {
      throw new APIError(TURNSTILE_REQUIRED_MESSAGE, 428)
    }
    return args
  }
  if (operation !== 'login') return args
  const ip = getClientIp(req.headers)
  const token = (req.data as { turnstileToken?: unknown } | undefined)?.turnstileToken
  if (token === undefined && (await loginFailuresOf(ip)) < LOGIN_FAILURES_BEFORE_CAPTCHA) return args
  if ((await verifyTurnstile(token, ip, 'login')) === 'failed') {
    throw new APIError(TURNSTILE_REQUIRED_MESSAGE, 428)
  }
  return args
}

const lockPlatformRole: CollectionBeforeOperationHook = async ({ args, operation, req }) => {
  if (operation !== 'update') return args

  const { data, id, overrideAccess } = args as {
    data?: { role?: unknown }
    id?: number | string
    overrideAccess?: boolean
  }
  // No id = a bulk update by `where`; field access still strips `role` there, there's just no
  // single document to compare against for the error message.
  if (overrideAccess === true || data?.role === undefined || id === undefined) return args

  const current = await req.payload.findByID({
    collection: 'users',
    id,
    depth: 0,
    overrideAccess: true,
    req,
  })
  if (current.role !== data.role) {
    throw new APIError('Platformní roli uživatele nelze měnit přes aplikaci.', 403)
  }

  return args
}

/** An anonymized account (shared/anonymizeUser) has a random password nobody knows and no
 * sessions left — this answers a sign-in attempt with a real reason, and is the last word should
 * one of those ever slip. */
const refuseAnonymizedLogin: CollectionBeforeLoginHook = ({ user }) => {
  if (user.anonymizedAt) throw new APIError('Tento účet byl smazán.', 401)
  return user
}

/** Collections holding a row that points at a user through a NOT NULL column, in the order they
 * have to go. Every FK to `users` here is `ON DELETE set null`, so each of these rows turns a
 * user DELETE into a not-null violation unless it's removed first — which is why deleting an
 * account provisioned from the superadmin panel (user + profile) always
 * failed. Event feedback hangs off a registration, so it's handled separately, before this. */
const USER_OWNED_COLLECTIONS: { collection: CollectionSlug; field: string }[] = [
  { collection: 'review-complaints', field: 'complainant' },
  { collection: 'volunteer-ratings', field: 'volunteer' },
  { collection: 'volunteer-ratings', field: 'ratedBy' },
  { collection: 'volunteer-invitations', field: 'volunteer' },
  { collection: 'volunteer-invitations', field: 'invitedBy' },
  { collection: 'registrations', field: 'user' },
  { collection: 'co-organizing-requests', field: 'requestedBy' },
  { collection: 'organizer-requests', field: 'user' },
  { collection: 'event-deletion-requests', field: 'requestedBy' },
  { collection: 'organizations', field: 'owner' },
  { collection: 'notifications', field: 'user' },
  { collection: 'exports', field: 'owner' },
  { collection: 'consents', field: 'user' },
  { collection: 'auth-identities', field: 'user' },
  { collection: 'user-roles', field: 'user' },
  { collection: 'profiles', field: 'user' },
]

const cleanupUserRelations: CollectionBeforeDeleteHook = async ({ id, req }) => {
  const { payload } = req

  // Events are the one thing that can't just be swept up with the account: `organizer` is NOT
  // NULL, and the event carries registrations, photos and reporting history that has to outlive
  // any single person. Say so in a way the panel can show, instead of failing on a DB constraint.
  const organized = await payload.count({
    collection: 'events',
    where: { organizer: { equals: id } },
    overrideAccess: true,
    req,
  })
  if (organized.totalDocs > 0 && isForceDelete(req)) {
    // The superadmin's force delete: the events go with the account, quietly (their cleanup takes
    // registrations, photos and invitations along — Events cleanupEventRelations).
    await payload.delete({ collection: 'events', where: { organizer: { equals: id } }, overrideAccess: true, req })
  } else if (organized.totalDocs > 0) {
    throw new APIError(
      `Uživatel je pořadatelem ${organized.totalDocs} akcí. Nejdřív je zrušte nebo předejte jinému pořadateli, potom půjde účet smazat.`,
      400,
    )
  }

  const registrations = await payload.find({
    collection: 'registrations',
    where: { user: { equals: id } },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  if (registrations.docs.length > 0) {
    await payload.delete({
      collection: 'event-feedback',
      where: { registration: { in: registrations.docs.map((doc) => doc.id) } },
      overrideAccess: true,
      req,
    })
  }

  await deleteNotificationsAbout(req, Number(id))

  // Sequential, not Promise.all — they share one transaction (`req`), and user-roles' own
  // afterDelete writes back to municipalities while it runs.
  for (const { collection, field } of USER_OWNED_COLLECTIONS) {
    await payload.delete({
      collection,
      where: { [field]: { equals: id } },
      overrideAccess: true,
      req,
    })
  }
}

/** Bookkeeping Payload changes on its own (sign-ins, lockouts, reset tokens) — not an admin's edit. */
const UNAUDITED_USER_FIELDS = new Set([
  'updatedAt',
  'createdAt',
  'sessions',
  'loginAttempts',
  'lockUntil',
  'resetPasswordToken',
  'resetPasswordExpiration',
  'resetPasswordRequestedAt',
  'salt',
  'hash',
])

/**
 * An account edited through the API — in practice the superadmin in the Payload admin (Users access
 * allows update to platform admins only): which fields changed, never their values, and whether the
 * password was set. Account management is on the audit record (vyhláška č. 409/2025 Sb. § 22 odst. 3);
 * the app's own Local API changes (anonymization, Google linking) carry entries of their own.
 */
/** Whether the update sets a password — read before the operation, while `data.password` is still
 * the plain field (Payload hashes and drops it on the way in). */
const notePasswordSet: CollectionBeforeOperationHook = ({ args, operation, context }) => {
  if (operation === 'update' && typeof (args as { data?: { password?: unknown } }).data?.password === 'string') {
    context.auditPasswordSet = true
  }
  return args
}

const auditAccountChange: CollectionAfterChangeHook = ({ doc, previousDoc, operation, req, context }) => {
  if (operation !== 'update' || !req.user || req.payloadAPI !== 'REST') return doc
  const current = doc as Record<string, unknown>
  const previous = (previousDoc ?? {}) as Record<string, unknown>
  const changedFields = Object.keys(current).filter(
    (key) => !UNAUDITED_USER_FIELDS.has(key) && JSON.stringify(current[key]) !== JSON.stringify(previous[key]),
  )
  const passwordSet = context.auditPasswordSet === true
  if (changedFields.length === 0 && !passwordSet) return doc
  writeAuditLog(req.payload, {
    action: passwordSet ? 'users.password-set-by-admin' : 'users.update',
    actor: Number(req.user.id),
    targetCollection: 'users',
    targetId: (doc as { id: number }).id,
    metadata: {
      changedFields,
      passwordSet,
      self: String(req.user.id) === String((doc as { id: number }).id),
    },
    source: req,
  })
  return doc
}

/** A corrected address starts clean — what Resend said was about the old one. */
const forgetUndeliverableAddress: CollectionBeforeChangeHook = ({ data, originalDoc, operation }) => {
  if (operation === 'update' && data.email && originalDoc?.email && data.email !== originalDoc.email) {
    data.emailUndeliverableAt = null
  }
  return data
}

/** Unlocking an account locked after failed sign-ins — a security decision, on the record. */
const auditUnlock: CollectionAfterOperationHook = async ({ operation, args, req, result }) => {
  if (operation !== 'unlock' || !req.user) return result
  const email = (args as { data?: { email?: unknown } }).data?.email
  let targetId: number | string = '-'
  if (typeof email === 'string') {
    const found = await req.payload
      .find({
        collection: 'users',
        where: { email: { equals: email.trim().toLowerCase() } },
        limit: 1,
        depth: 0,
        overrideAccess: true,
      })
      .catch(() => null)
    if (found?.docs[0]) targetId = found.docs[0].id
  }
  writeAuditLog(req.payload, {
    action: 'users.unlock',
    actor: Number(req.user.id),
    targetCollection: 'users',
    targetId,
    source: req,
  })
  return result
}

export const Users: CollectionConfig = {
  slug: 'users',
  admin: {
    useAsTitle: 'email',
    defaultColumns: ['email', 'role', 'updatedAt'],
  },
  access: {
    // The Payload admin panel (/admin) is the platform team's alone — obec admins and organizers work
    // in the app. Payload's default lets any signed-in account open it; the data stays guarded by each
    // collection's access, but the panel itself has no business answering them. An admin without a
    // second factor is no admin here either (strategies/payload-token-jwt).
    admin: ({ req: { user } }) => user?.role === 'admin',
    // Real account creation always goes through /api/auth/register (overrideAccess: true).
    // No client should ever be able to hit Payload's built-in REST create directly.
    create: () => false,
    read: ({ req: { user } }) => {
      if (!user) return false
      if (user.role === 'admin') return true
      return { id: { equals: user.id } }
    },
    // Only a platform superadmin may edit a user's record. `role` itself is off-limits to
    // everyone over the API — see the field's own access below.
    update: ({ req: { user } }) => user?.role === 'admin',
    // Deleting an account anonymizes it (POST /api/account/delete, or the superadmin's
    // …/users/:id/anonymize) — its registrations, attendance and ratings stay in the obec's and the
    // organizers' overviews. A hard delete would take them along, so it's left to scripts on the
    // Local API (overrideAccess), where cleanupUserRelations still makes room for it.
    delete: () => false,
    // Payload's /api/users/unlock would otherwise let any signed-in user lift the lockout of
    // any account (the superadmin's included) and keep guessing its password.
    unlock: ({ req: { user } }) => user?.role === 'admin',
  },
  auth: {
    tokenExpiration: 7200, // 2 hours
    // Payload's own verification (a link with a token, login blocked until clicked) stays off: a
    // password sign-up proves its address with a code in onboarding instead (`emailVerifiedAt`),
    // a Google one through the provider (auth-identities.emailVerified).
    verify: false,
    maxLoginAttempts: 5,
    lockTime: 600 * 1000, // 10 minutes
    // The reset e-mail promises one hour; spelled out so it can't drift with Payload's default.
    forgotPassword: { expiration: 60 * 60 * 1000 },
    strategies: [payloadTokenJwtStrategy],
  },
  fields: [
    // email is added automatically by Payload auth
    {
      name: 'role',
      type: 'select',
      label: 'Role',
      defaultValue: 'user',
      required: true,
      saveToJWT: true,
      options: [
        { label: 'Admin', value: 'admin' },
        { label: 'User', value: 'user' },
      ],
      // A superadmin handing platform rights to someone else is deliberately not a thing the
      // app can do — the superadmin panel has no control for it, and this makes sure no REST
      // call can either. Seeding the first superadmin runs with `overrideAccess: true`, which
      // skips field access, so bootstrapping is unaffected.
      access: { update: () => false },
      admin: {
        position: 'sidebar',
        description:
          'Platform-level role — controls Payload admin access, not community roles. Not editable through the app: grant it from a seed/script (Local API) only.',
      },
    },
    {
      // When the account was last used (any signed-in request, at most once in LAST_SEEN_EVERY_MS — the
      // auth strategy). What an "active user" is counted from for the obec's licence (lib/billing/
      // active-users). Nobody writes it through the API; only the platform reads it.
      name: 'lastSeenAt',
      type: 'date',
      index: true,
      access: { read: ({ req: { user } }) => user?.role === 'admin', create: () => false, update: () => false },
      admin: { readOnly: true, position: 'sidebar' },
    },
    {
      // When the account proved it owns its address: the e-mail code (lib/auth/email-verification)
      // for a password sign-up, Google for a Google one (link-account). Onboarding can't be
      // finished without it (Profiles hook). Nobody sets it through the API.
      name: 'emailVerifiedAt',
      type: 'date',
      access: { create: () => false, update: () => false },
      admin: {
        readOnly: true,
        position: 'sidebar',
        description: 'Kdy účet ověřil svůj e-mail (kódem z e-mailu nebo přes Google).',
      },
    },
    {
      // When the last e-mail code actually left (lib/auth/email-verification). Onboarding tells
      // "on its way" from "never sent" by it, and the unverified-accounts retention rule only
      // removes an account that was sent one — older accounts and staff-created ones never were.
      name: 'emailCodeSentAt',
      type: 'date',
      access: { read: ({ req: { user } }) => user?.role === 'admin', create: () => false, update: () => false },
      admin: { readOnly: true, position: 'sidebar', description: 'Kdy byl naposledy odeslán ověřovací kód.' },
    },
    {
      // Since when Resend delivers nothing to this address (lib/email/deliverability, written straight
      // on the row by the webhook). The person sees it as a notice in the app.
      name: 'emailUndeliverableAt',
      type: 'date',
      access: { create: () => false, update: () => false },
      admin: {
        readOnly: true,
        position: 'sidebar',
        description:
          'Od kdy na adresu nejdou doručit e-maily (neexistuje, nebo je příjemce označil za spam). Zmizí po opravě adresy nebo po odebrání ze seznamu Suppressions v Resendu.',
      },
    },
    {
      // Set once by shared/anonymizeUser — never by a client.
      name: 'anonymizedAt',
      type: 'date',
      access: { create: () => false, update: () => false },
      admin: {
        readOnly: true,
        position: 'sidebar',
        description:
          'When the account was deleted. Its personal data is gone; the row stays so the registrations, attendance and ratings hanging off it keep counting in the overviews.',
      },
    },
    // Second factor of a platform admin (lib/auth/totp, lib/auth/admin-mfa). Set only by the
    // /api/auth/mfa routes, straight on the row; the secrets never leave the server (`hidden`).
    {
      name: 'totpEnabledAt',
      type: 'date',
      access: { create: () => false, update: () => false },
      admin: { readOnly: true, position: 'sidebar', description: 'Kdy si účet zapnul dvoufázové ověření.' },
    },
    { name: 'totpSecret', type: 'text', hidden: true, access: { create: () => false, update: () => false } },
    { name: 'totpPendingSecret', type: 'text', hidden: true, access: { create: () => false, update: () => false } },
    { name: 'totpLastStep', type: 'number', hidden: true, access: { create: () => false, update: () => false } },
    { name: 'totpRecoveryCodes', type: 'json', hidden: true, access: { create: () => false, update: () => false } },
  ],
  hooks: {
    beforeLogin: [refuseAnonymizedLogin, requireAdminSecondFactor],
    beforeOperation: [requireLoginCaptcha, lockPlatformRole, notePasswordSet],
    beforeValidate: [setGeneratedPasswordIfMissing],
    beforeChange: [forgetUndeliverableAddress],
    beforeDelete: [cleanupUserRelations],
    afterLogin: [logLoginSuccess],
    afterLogout: [logLogout],
    afterForgotPassword: [logForgotPasswordIssued],
    afterChange: [auditAccountChange],
    afterOperation: [auditUnlock],
  },
  timestamps: true,
}
