import type { Payload, PayloadRequest } from 'payload'

import { composeEmail } from '@/lib/email/layout'
import { PROCESSING_TERMS_VERSION, TERMS_VERSION, type LegalAttachment } from '@/lib/legal'
import { logger, serializeError } from '@/lib/logger'
import { enqueueOrPark } from '@/lib/outbox'

/**
 * What an organizer accepts before Lonvita processes anyone's data for them (Podmínky užívání čl. 4.1,
 * 4.2 a 19.2): the terms incl. the part for organizers, the processing terms, and that they are 18. An
 * obec's own admins act under the obec's contract instead.
 */
export const ORGANIZER_ACCEPTANCES = [
  { type: 'organizer_terms', version: TERMS_VERSION },
  { type: 'processing_terms', version: PROCESSING_TERMS_VERSION },
  { type: 'age_18_plus', version: '1.0' },
] as const

export const ORGANIZER_TERMS_REQUIRED_MESSAGE =
  'Než začnete pořádat akce, přijměte prosím podmínky pro pořadatele — nabídneme vám je na stránce Vytvořit akci.'
export const ADULTS_ONLY_MESSAGE = 'Pořadatelem ani zástupcem obce nemůže být osoba mladší 18 let.'

/** Whether the person accepted all of it — any version: a later one is announced, not asked for again. */
export async function hasOrganizerAcceptance(payload: Payload, userId: number | string, req?: PayloadRequest): Promise<boolean> {
  const { docs } = await payload.find({
    collection: 'consents',
    where: {
      and: [
        { user: { equals: userId } },
        { type: { in: ORGANIZER_ACCEPTANCES.map((a) => a.type) } },
        { revokedAt: { exists: false } },
      ],
    },
    select: { type: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  const given = new Set<string>(docs.map((d) => d.type))
  return ORGANIZER_ACCEPTANCES.every((a) => given.has(a.type))
}

/** Records the acceptance (what isn't on record yet) and confirms it by e-mail. */
export async function recordOrganizerAcceptance(payload: Payload, user: { id: number; email: string }): Promise<void> {
  if (await hasOrganizerAcceptance(payload, user.id)) return
  const grantedAt = new Date().toISOString()
  for (const { type, version } of ORGANIZER_ACCEPTANCES) {
    await payload.create({
      collection: 'consents',
      data: { user: user.id, type, version, grantedAt },
      overrideAccess: true,
    })
  }
  await confirmAcceptance(payload, user, 'organizer')
}

/**
 * The confirmation of a contract concluded on the platform, with the accepted text attached
 * (Podmínky užívání čl. 4.1). Never throws — the acceptance stands without it, and the outbox keeps
 * the e-mail through a queue outage.
 */
export async function confirmAcceptance(
  payload: Payload,
  user: { id: number; email: string },
  as: 'user' | 'organizer',
): Promise<void> {
  const documents: LegalAttachment[] = as === 'organizer' ? ['terms', 'processing_terms'] : ['terms']
  const subject = as === 'organizer' ? 'Potvrzení: podmínky pro pořadatele' : 'Potvrzení: podmínky užívání Lonvity'
  try {
    await enqueueOrPark(payload, {
      jobId: `legal-confirmation-${as}-${user.id}-${Date.now()}`,
      job: {
        jobType: 'send-email',
        payload: {
          to: user.email,
          subject,
          body: composeEmail(subject, {
            preheader: 'V příloze najdete text, který jste přijali.',
            footer: { kind: 'company' },
            blocks: [
              as === 'organizer'
                ? `potvrzujeme, že jste přijali Podmínky užívání (verze ${TERMS_VERSION}) včetně části pro pořadatele a Zpracovatelské podmínky (verze ${PROCESSING_TERMS_VERSION}).`
                : `potvrzujeme uzavření smlouvy o užívání Lonvity. Při registraci jste přijali Podmínky užívání (verze ${TERMS_VERSION}).`,
              'Celé znění najdete v příloze. Doporučujeme si ho uložit.',
              { button: ['Zobrazit podmínky', '/podminky'] },
            ],
          }).body,
          legalDocuments: documents,
        },
      },
    })
  } catch (error) {
    logger.error('Confirmation of accepted terms not sent', {
      event: 'legal.confirmation_failed',
      userId: user.id,
      ...serializeError(error),
    })
  }
}
