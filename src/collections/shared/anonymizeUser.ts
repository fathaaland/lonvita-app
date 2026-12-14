import { randomBytes } from 'node:crypto'

import type { Payload, PayloadRequest } from 'payload'
import { APIError, commitTransaction, createLocalReq, initTransaction, killTransaction } from 'payload'

import { notYetEnded } from '../Events'
import { writeAuditLog } from './auditLog'
import { isMediaReferenced } from './mediaReferences'
import { deleteNotificationsAbout } from './notify'
import { notDeleted } from './softDelete'
import type { AccountDeletionBlockingEvent, AccountDeletionSoleAdminObec } from '@/lib/accountDeletion'
import { ageOn } from '@/lib/analytics'
import { logger, serializeError } from '@/lib/logger'
import { relationNumber } from '@/lib/relations'

/** What everyone sees in place of a deleted account's name — on past events, in "Kdo dále jde",
 * as the author of a volunteer rating. */
export const ANONYMOUS_NAME = 'Anonymní uživatel'

/** An "individual" organization carries its owner's own name — it goes with them. A business or a
 * club keeps its name: it isn't the person's. */
export const FORMER_ORGANIZER_NAME = 'Bývalý pořadatel'

/** Events `userId` runs or co-organizes that haven't taken place yet — the account can't go while
 * there are any: they're cancelled, or left through an EventDeletionRequest, first. */
export async function findEventsBlockingDeletion(
  payload: Payload,
  userId: number | string,
  req?: PayloadRequest,
): Promise<AccountDeletionBlockingEvent[]> {
  const events = await payload.find({
    collection: 'events',
    where: {
      and: [
        { or: [{ organizer: { equals: userId } }, { coOrganizers: { in: [userId] } }] },
        { status: { not_equals: 'cancelled' } },
        notDeleted,
        notYetEnded(),
      ],
    },
    select: { title: true, dateTime: true },
    sort: 'dateTime',
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  return events.docs.map((e) => ({ id: String(e.id), title: e.title, date_time: e.dateTime }))
}

/** Obce where `userId` is the only "municipality_admin" — the account can't go while there are any:
 * nobody would be left to approve organizers, decide escalated deletions or review complaints there. */
export async function findMunicipalitiesSolelyAdministeredBy(
  payload: Payload,
  userId: number | string,
  req?: PayloadRequest,
): Promise<AccountDeletionSoleAdminObec[]> {
  const own = await payload.find({
    collection: 'user-roles',
    where: { and: [{ user: { equals: userId } }, { role: { equals: 'municipality_admin' } }] },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  const municipalityIds = [
    ...new Set(own.docs.map((r) => relationNumber(r.municipality)).filter((id): id is number => id !== null)),
  ]
  if (municipalityIds.length === 0) return []

  const all = await payload.find({
    collection: 'user-roles',
    where: { and: [{ municipality: { in: municipalityIds } }, { role: { equals: 'municipality_admin' } }] },
    select: { municipality: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  const adminCount = new Map<number, number>()
  for (const role of all.docs) {
    const id = relationNumber(role.municipality)
    if (id !== null) adminCount.set(id, (adminCount.get(id) ?? 0) + 1)
  }
  const sole = municipalityIds.filter((id) => adminCount.get(id) === 1)
  if (sole.length === 0) return []

  const municipalities = await payload.find({
    collection: 'municipalities',
    where: { id: { in: sole } },
    select: { name: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  return municipalities.docs.map((m) => ({ id: String(m.id), name: m.name }))
}

/** Uploads to remove once the anonymization has committed — S3 can't roll back with the database. */
export type AnonymizedFiles = { mediaIds: number[]; exportIds: number[] }

/**
 * Deleting an account. The person goes — name, contacts, photo, birthday, sign-in, everything they
 * wrote in their own words — but the row and what hangs off it stay, so the obec's and the
 * organizers' overviews (registrations, attendance, ratings, residents aged 50+) count exactly as
 * before:
 * - their places on events that haven't started are given up (the team told, without a name), and
 *   pending volunteer invitations or offers withdrawn;
 * - past registrations, attendance and event ratings stay, minus excuses, notes and comments;
 * - what only described them goes: Google sign-in, consents, notifications (their own, and other
 *   people's that name or quote them), exports, the ratings
 *   they got as a volunteer, their requests to organize and the complaints the obec hasn't
 *   decided yet;
 * - an organizer's organization is hidden (an "individual" one loses its name), and every role
 *   goes;
 * - the profile keeps its obec, its sign-up date and whether they're 50+ (`over50`); the account an
 *   address nobody owns, a password nobody knows and no sessions.
 *
 * Refused for an account already anonymized (409), a platform admin's (403 — the platform can't be
 * left without one) and anyone still running an event ahead (400, the events named). Pass the `req`
 * of a transaction; remove the returned files once it has committed (removeAnonymizedFiles).
 */
export async function anonymizeUser(req: PayloadRequest, userId: number): Promise<AnonymizedFiles> {
  const { payload } = req
  const user = await payload.findByID({ collection: 'users', id: userId, depth: 0, overrideAccess: true, req }).catch(() => null)
  if (!user) throw new APIError('Účet neexistuje.', 404)
  if (user.anonymizedAt) throw new APIError('Účet už byl smazán.', 409)
  if (user.role === 'admin') throw new APIError('Účet správce platformy v aplikaci smazat nejde.', 403)

  const soleAdminOf = await findMunicipalitiesSolelyAdministeredBy(payload, userId, req)
  if (soleAdminOf.length > 0) {
    throw new APIError(
      `Účet nejde smazat — je jediný admin obce ${soleAdminOf.map((m) => m.name).join(', ')}. Nejdřív musí obec dostat dalšího admina; určí ho správce Lonvity.`,
      400,
    )
  }

  const blocking = await findEventsBlockingDeletion(payload, userId, req)
  if (blocking.length > 0) {
    throw new APIError(
      `Účet nejde smazat, dokud pořádáte akce, které ještě neproběhly: ${blocking.map((e) => `„${e.title}“`).join(', ')}. Zrušte je, nebo z nich odejděte přes žádost o smazání.`,
      400,
    )
  }

  const now = new Date()
  const nowIso = now.toISOString()
  const find = { depth: 0, pagination: false, overrideAccess: true, req } as const

  // Their places on events ahead — through the collection, so capacity, reminders and the team's
  // notice all follow (Registrations, `accountDeleted`).
  const registrations = await payload.find({ collection: 'registrations', where: { user: { equals: userId } }, ...find })
  const active = registrations.docs.filter((r) => r.status === 'pending' || r.status === 'approved')
  const upcoming = active.length
    ? await payload.find({
        collection: 'events',
        where: { and: [{ id: { in: active.map((r) => relationNumber(r.event)) } }, { dateTime: { greater_than: nowIso } }] },
        select: { title: true },
        ...find,
      })
    : { docs: [] }
  const upcomingIds = new Set(upcoming.docs.map((e) => e.id))
  for (const registration of active.filter((r) => upcomingIds.has(relationNumber(r.event)!))) {
    await payload.update({
      collection: 'registrations',
      id: registration.id,
      data: { status: 'cancelled' },
      overrideAccess: true,
      context: { accountDeleted: true },
      req,
    })
  }
  const pendingInvitations = await payload.find({
    collection: 'volunteer-invitations',
    where: { and: [{ volunteer: { equals: userId } }, { status: { equals: 'pending' } }] },
    ...find,
  })
  for (const invitation of pendingInvitations.docs) {
    await payload.update({
      collection: 'volunteer-invitations',
      id: invitation.id,
      data: { status: 'withdrawn' },
      overrideAccess: true,
      context: { withdrawingVolunteerInvitations: true },
      req,
    })
  }

  // Their own words — straight through the adapter: nothing about these rows changes but the text.
  await payload.db.updateMany({
    collection: 'registrations',
    where: { user: { equals: userId } },
    data: { excuseMessage: null },
    req,
  })
  if (registrations.docs.length > 0) {
    await payload.db.updateMany({
      collection: 'event-feedback',
      where: { registration: { in: registrations.docs.map((r) => r.id) } },
      data: { comment: null },
      req,
    })
  }
  await payload.db.updateMany({
    collection: 'volunteer-invitations',
    where: { or: [{ volunteer: { equals: userId } }, { invitedBy: { equals: userId } }] },
    data: { message: null },
    req,
  })
  await payload.db.updateMany({
    collection: 'pool-invitations',
    where: { invitedBy: { equals: userId } },
    data: { message: null },
    req,
  })
  // `reason` is required — the obec's decision on the complaint stays, the complainant's words don't.
  // One still undecided has nobody left to answer, so it goes below.
  await payload.db.updateMany({
    collection: 'review-complaints',
    where: { and: [{ complainant: { equals: userId } }, { status: { not_equals: 'pending' } }] },
    data: { reason: '—' },
    req,
  })

  // What only described them — and their asks nobody should decide on any more: a pending request
  // to organize would otherwise still wait in the obec's Žádosti, approvable for an account that's gone.
  await payload.delete({
    collection: 'review-complaints',
    where: { and: [{ complainant: { equals: userId } }, { status: { equals: 'pending' } }] },
    overrideAccess: true,
    req,
  })
  for (const [collection, field] of [
    ['organizer-requests', 'user'],
    ['volunteer-ratings', 'volunteer'],
    ['auth-identities', 'user'],
    ['consents', 'user'],
    ['notifications', 'user'],
    ['favorites', 'user'],
    ['pool-invitations', 'user'],
  ] as const) {
    await payload.delete({ collection, where: { [field]: { equals: userId } }, overrideAccess: true, req })
  }
  await deleteNotificationsAbout(req, userId)
  const mediaIds: number[] = []
  const exports = await payload.find({ collection: 'exports', where: { owner: { equals: userId } }, select: {}, ...find })

  // Organizing: past events stay theirs (and so the obec's history), the organization is hidden.
  const organizations = await payload.find({ collection: 'organizations', where: { owner: { equals: userId } }, ...find })
  for (const organization of organizations.docs) {
    const individual = organization.type === 'individual'
    if (individual && relationNumber(organization.avatar) !== null) mediaIds.push(relationNumber(organization.avatar)!)
    await payload.db.updateOne({
      collection: 'organizations',
      id: organization.id,
      data: {
        deletedAt: organization.deletedAt ?? nowIso,
        ...(individual ? { name: FORMER_ORGANIZER_NAME, description: null, avatar: null, avatarUrl: null } : {}),
      },
      req,
    })
  }
  if (organizations.docs.length > 0) {
    // Nobody is left to accept an invitation to co-organize.
    await payload.db.updateMany({
      collection: 'co-organizing-requests',
      where: { and: [{ organization: { in: organizations.docs.map((o) => o.id) } }, { status: { equals: 'pending' } }] },
      data: { status: 'rejected', reviewedAt: nowIso },
      req,
    })
  }
  await payload.delete({
    collection: 'user-roles',
    where: { user: { equals: userId } },
    overrideAccess: true,
    // The account itself is going — nobody to tell their role went with it (UserRoles).
    context: { accountDeleted: true },
    req,
  })

  // The profile keeps what the obec's overview counts by; the account, nothing to sign in with.
  const profile = (await payload.find({ collection: 'profiles', where: { user: { equals: userId } }, limit: 1, ...find })).docs[0]
  if (profile) {
    if (relationNumber(profile.avatar) !== null) mediaIds.push(relationNumber(profile.avatar)!)
    await payload.db.updateOne({
      collection: 'profiles',
      id: profile.id,
      data: {
        fullName: ANONYMOUS_NAME,
        over50: profile.dateOfBirth ? ageOn(profile.dateOfBirth, now) >= 50 : Boolean(profile.over50),
        avatar: null,
        phone: null,
        dateOfBirth: null,
        gender: null,
        notifyEmail: false,
        notifyInApp: false,
        isVolunteer: false,
        volunteerNote: null,
        volunteerSince: null,
        volunteerMunicipality: null,
        volunteerAllowEmail: false,
        volunteerContactEmail: null,
        volunteerAllowPhone: false,
        volunteerContactPhone: null,
      },
      req,
    })
    // The adapter writes many-valued fields as an upsert of the whole row, which would blank the
    // columns not passed (its `user`, its obec) — these two go through the collection instead. Its
    // hooks have nothing left to react to: the volunteer flag is already off.
    await payload.update({
      collection: 'profiles',
      id: profile.id,
      data: { interests: [], volunteerFocus: [] },
      overrideAccess: true,
      req,
    })
  }
  await payload.db.updateOne({
    collection: 'users',
    id: userId,
    data: {
      email: `smazany-${userId}@anonymized.invalid`,
      salt: randomBytes(16).toString('hex'),
      hash: randomBytes(64).toString('hex'),
      sessions: [],
      resetPasswordToken: null,
      resetPasswordExpiration: null,
      loginAttempts: 0,
      lockUntil: null,
      lastSeenAt: null,
      emailUndeliverableAt: null,
      anonymizedAt: nowIso,
    },
    req,
  })

  return { mediaIds, exportIds: exports.docs.map((e) => e.id) }
}

/** The uploads of an account anonymizeUser has just committed — their own deletes remove the files
 * from S3. Never throws: a file left behind is logged, the account is gone either way. */
export async function removeAnonymizedFiles(payload: Payload, userId: number, files: AnonymizedFiles): Promise<void> {
  const removals = [
    ...files.mediaIds.map((id) => ({ collection: 'media' as const, id })),
    ...files.exportIds.map((id) => ({ collection: 'exports' as const, id })),
  ]
  for (const { collection, id } of removals) {
    try {
      // An avatar field takes any media id, so the account's "own" photo may be somebody else's
      // upload, still on their profile, organization or event. Only an upload nobody shows goes.
      if (collection === 'media' && (await isMediaReferenced(payload, id))) continue
      await payload.delete({ collection, id, overrideAccess: true })
    } catch (error) {
      logger.error('Anonymized account file not removed', {
        event: 'users.anonymize_file_cleanup_failed',
        userId,
        collection,
        id,
        ...serializeError(error),
      })
    }
  }
}

/**
 * anonymizeUser in a transaction of its own, then the files, then the audit trail — what both ways
 * of deleting an account do (POST /api/account/delete for one's own, the superadmin's
 * …/users/:id/anonymize). Answers with the HTTP status and, on a refusal, the reason to show.
 */
export async function deleteAccount(
  payload: Payload,
  actor: { id: number },
  userId: number,
  source?: { headers?: unknown },
): Promise<{ status: 200 } | { status: number; error: string }> {
  const req = await createLocalReq({ user: actor as never }, payload)
  const shouldCommit = await initTransaction(req)
  let files: AnonymizedFiles
  try {
    files = await anonymizeUser(req, userId)
    if (shouldCommit) await commitTransaction(req)
  } catch (error) {
    if (shouldCommit) await killTransaction(req)
    if (error instanceof APIError && error.status < 500) return { status: error.status, error: error.message }
    logger.error('Account deletion failed', {
      event: 'users.anonymize_failed',
      userId,
      actorId: actor.id,
      ...serializeError(error),
    })
    return { status: 500, error: 'Účet se nepodařilo smazat.' }
  }

  await removeAnonymizedFiles(payload, userId, files)
  writeAuditLog(payload, {
    source,
    action: 'users.anonymize',
    actor: actor.id,
    targetCollection: 'users',
    targetId: userId,
    metadata: { self: actor.id === userId },
  })
  return { status: 200 }
}
