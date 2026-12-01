import { composeEmail } from '@/lib/email/layout'
import { logger } from '@/lib/logger'

import { getWorkerPayload } from '../runtime/payload'
import { processEmailJob } from './email.processor'

import type { PasswordResetJobData, PasswordResetJobResult } from '@/lib/queue/contracts'

type DispatchContext = {
  jobId?: string
  attemptsMade?: number
}

const resetPasswordEmail = (resetUrl: string) =>
  composeEmail('Nastavení nového hesla do Lonvity', {
    preheader: 'Odkaz platí 1 hodinu.',
    footer: { kind: 'password' },
    blocks: [
      'dostali jsme žádost o nové heslo k vašemu účtu v Lonvitě. Nové heslo nastavíte přes tlačítko níže.',
      { button: ['Nastavit nové heslo', resetUrl] },
      `Odkaz platí 1 hodinu a jde použít jen jednou. Pokud tlačítko nefunguje, zkopírujte do prohlížeče tuto adresu: ${resetUrl}`,
    ],
  })

/**
 * Mints the reset token and e-mails the link — or, for an address with no account, does nothing
 * but log it. The e-mail goes straight to Resend from here rather than through a send-email job,
 * so the link (a bearer credential for an hour) never sits in Redis with the finished job.
 *
 * A failed send fails the job and the retry mints a fresh token, which simply replaces the one
 * that never arrived.
 */
export const processPasswordResetJob = async (
  data: PasswordResetJobData,
  context: DispatchContext = {},
): Promise<PasswordResetJobResult> => {
  const payload = await getWorkerPayload()

  // null for an address nobody registered (Payload stays silent on purpose); anything thrown is
  // a real failure and retries the job.
  const token = await payload.forgotPassword({
    collection: 'users',
    overrideAccess: true,
    disableEmail: true,
    data: { email: data.email },
  })
  if (!token) {
    // Recorded at info because a sudden run of these is how account enumeration looks from
    // the inside.
    logger.info('Forgot password rejected', {
      event: 'auth.forgot_password_rejected',
      reason: 'no_matching_account',
      userEmail: data.email,
    })
    return { sent: false, skipped: 'no_matching_account' }
  }

  const resetUrl = `${data.appUrl}/reset-password?token=${encodeURIComponent(token)}`
  const { messageId } = await processEmailJob(
    { to: data.email, ...resetPasswordEmail(resetUrl) },
    { ...context, idempotent: false },
  )

  logger.info('Forgot password e-mail sent', {
    event: 'auth.forgot_password_email_sent',
    userEmail: data.email,
    jobId: context.jobId,
    messageId,
  })
  return { sent: true, messageId }
}
