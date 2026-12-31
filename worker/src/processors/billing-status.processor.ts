import { fixCreditBases } from '@/lib/billing/credit-basis'
import { reviewLicenceTiers } from '@/lib/billing/licence-tier'
import { advanceBillingStatuses } from '@/lib/billing/status-step'

import { getWorkerPayload } from '../runtime/payload'

import type { BillingStatusJobResult } from '@/lib/queue/contracts'

/** Daily: each obec's licence band and AI credit against its licence year (lib/billing/licence-tier,
 * credit-basis), then unpaid and
 * ended obce moved on (lib/billing/status-step). */
export const processBillingStatusJob = async (now: Date = new Date()): Promise<BillingStatusJobResult> => {
  const payload = await getWorkerPayload()
  const credits = await fixCreditBases(payload, now)
  const tiers = await reviewLicenceTiers(payload, now)
  const result = await advanceBillingStatuses(payload, now)
  return {
    ...result,
    tiersFixed: tiers.fixed,
    tiersEvaluated: tiers.evaluated,
    tiersRaised: tiers.raised,
    failed: result.failed + tiers.failed + credits.failed,
  }
}
