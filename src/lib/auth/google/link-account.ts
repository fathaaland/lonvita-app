import { randomBytes } from 'node:crypto'

import { markEmailVerified } from '@/lib/auth/email-verification'
import { upsertUser } from '@/lib/auth/users'

import { importGoogleAvatar } from './avatar'

import type { GoogleProfile } from './provider'
import type { Payload } from 'payload'
import type { User } from '@/payload-types'
import { endAllSessions } from '@/lib/auth/sessions'

/**
 * Turns a Google profile into a Lonvita account. This is where the whole flow's security
 * actually lives, so the rules are explicit rather than implied:
 *
 * 1. A known `sub` logs straight in. The subject id is the account key, not the address —
 *    an address can be reassigned inside a Workspace domain, `sub` cannot.
 * 2. An unknown `sub` may only reach an existing account when Google says the address is
 *    verified. Without that check, anyone who can set an arbitrary unverified address at any
 *    provider could walk into the matching Lonvita account.
 * 3. No verified address means no account at all — neither linked nor created.
 * 4. Linking to a password account that was never proven (no other identity, no e-mail code)
 *    drops that password — it may have been set by whoever registered the address first.
 * 5. Google's verified address counts as proven for the account (`emailVerifiedAt`) — a Google
 *    sign-up never enters the e-mail code onboarding asks a password sign-up for.
 */

/** Stamps `emailVerifiedAt` when Google vouches for the very address the account is under. */
const markVerifiedByGoogle = async (payload: Payload, user: User, profile: GoogleProfile) => {
  if (user.emailVerifiedAt || !profile.emailVerified || !profile.email) return
  if (profile.email.toLowerCase() !== user.email.toLowerCase()) return
  await markEmailVerified(payload, user.id)
}

export type GoogleSignInResult =
  | { ok: true; user: User; linked: boolean }
  | { ok: false; reason: 'no-email' | 'email-unverified' }

export async function resolveGoogleUser(payload: Payload, profile: GoogleProfile): Promise<GoogleSignInResult> {
  const existing = await payload.find({
    collection: 'auth-identities',
    where: { and: [{ provider: { equals: 'google' } }, { providerSubject: { equals: profile.providerSubject } }] },
    depth: 0,
    limit: 1,
    overrideAccess: true,
  })

  const identity = existing.docs[0]
  if (identity) {
    const userId = typeof identity.user === 'object' ? identity.user.id : identity.user
    const user = await payload.findByID({ collection: 'users', id: userId, overrideAccess: true })

    await payload.update({
      collection: 'auth-identities',
      id: identity.id,
      data: {
        email: profile.email,
        emailVerified: profile.emailVerified,
        lastLoginAt: new Date().toISOString(),
        lastSyncedAt: new Date().toISOString(),
      },
      overrideAccess: true,
    })
    // Identities from before photos existed get theirs on the next sign-in.
    if (!identity.avatarImportedAt) await importGoogleAvatar(payload, identity.id, user.id, profile)
    // Identities from before e-mail verification existed get it on the next sign-in.
    await markVerifiedByGoogle(payload, user, profile)

    return { ok: true, user, linked: false }
  }

  if (!profile.email) return { ok: false, reason: 'no-email' }
  if (!profile.emailVerified) return { ok: false, reason: 'email-unverified' }

  // Whether this is a link or a fresh sign-up has to be read before the upsert, not inferred
  // from the row afterwards.
  const byEmail = await payload.find({
    collection: 'users',
    where: { email: { equals: profile.email } },
    depth: 0,
    limit: 1,
    overrideAccess: true,
  })
  const linkedToExistingAccount = byEmail.docs.length > 0

  // Signing up with a password proves nothing about the address until its e-mail code is entered,
  // so anyone could have registered it first, waiting for its owner to arrive through Google. Once
  // Google proves the owner, a password nobody ever proved goes: it's replaced with a random one,
  // and the owner sets their own through "zapomenuté heslo" if they want one at all. A password
  // whose account entered the code was set by the address's owner, and stays.
  if (linkedToExistingAccount) {
    const proven = await payload.count({
      collection: 'auth-identities',
      where: { user: { equals: byEmail.docs[0].id } },
      overrideAccess: true,
    })
    if (proven.totalDocs === 0 && !byEmail.docs[0].emailVerifiedAt) {
      await payload.update({
        collection: 'users',
        id: byEmail.docs[0].id,
        data: { password: randomBytes(32).toString('base64url') },
        overrideAccess: true,
      })
      // …and every session opened with it ends: whoever registered the address first is signed out.
      await endAllSessions(payload, byEmail.docs[0].id)
    }
  }

  // Find-or-create by address, profile row included — the same path every other sign-up uses.
  const user = await upsertUser({ payload, email: profile.email, fullName: profile.fullName ?? undefined })

  const created = await payload.create({
    collection: 'auth-identities',
    data: {
      user: user.id,
      provider: 'google',
      providerSubject: profile.providerSubject,
      providerType: 'social',
      email: profile.email,
      emailVerified: profile.emailVerified,
      lastLoginAt: new Date().toISOString(),
      lastSyncedAt: new Date().toISOString(),
    },
    overrideAccess: true,
  })
  await importGoogleAvatar(payload, created.id, user.id, profile)
  await markVerifiedByGoogle(payload, user, profile)

  return { ok: true, user, linked: linkedToExistingAccount }
}
