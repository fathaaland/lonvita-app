import type { Payload } from 'payload'

import { computeUsageCost, getUsagePricing } from '@/lib/providers/usage-pricing'
import { recordUsageEvent } from '@/lib/usage/record-usage'
import { logger } from '@/lib/logger'

import {
  ImportAiError,
  importModels,
  TOKEN_CAP_MESSAGE,
  type AiMeter,
  type extractEventDetailsWithAi,
  type extractPosterDetailsWithAi,
  type extractEventsWithAi,
  type suggestAdapterWithAi,
} from './ai'
import { pragueToday, pragueWallTimeToIso } from './time'

/**
 * The imports' AI calls on the usage-events ledger (lib/usage — the same accounting hbai-app uses),
 * each counted against the obec. Obce pay a flat fee for imports: the ledger is what their imports
 * cost us. The only cap is technical — the input tokens of one run (meterAi).
 */

/** Whose import a call was made for — always against the obec's package; an organizer's import also
 * names their organization, so the obec sees who used how much of it. */
export type UsageAttribution = {
  municipality: number
  organization?: number | null
  user?: number | null
  eventSource?: number | null
  importRun?: number | null
}

/** What a run's calls added up to — kept on the run (ImportRuns). */
export type UsageTotals = {
  aiCalls: number
  inputTokens: number
  outputTokens: number
  costUsd: number
}

export const emptyTotals = (): UsageTotals => ({
  aiCalls: 0,
  inputTokens: 0,
  outputTokens: 0,
  costUsd: 0,
})

/** The start of the calendar month `now` falls in, in Prague. */
export const pragueMonthStart = (now: Date): Date => new Date(pragueWallTimeToIso(`${pragueToday(now).slice(0, 7)}-01`, null))

/** Whether the platform's admins switched AI reads off for everybody (ImportSettings). */
export async function isAiSwitchedOff(payload: Payload): Promise<boolean> {
  const settings = await payload.findGlobal({ slug: 'import-settings', depth: 0, overrideAccess: true }).catch(() => null)
  return settings?.aiEnabled === false
}

const REFUSALS = {
  token_cap: TOKEN_CAP_MESSAGE,
  suspended: 'Služby obce jsou pozastavené — čtou se jen kalendáře iCal a strukturovaná data.',
  disabled: 'Zpracování pomocí AI je dočasně vypnuté — zatím se čtou jen kalendáře iCal a strukturovaná data.',
  unpriced: 'Zpracování pomocí AI je dočasně mimo provoz — zatím se čtou jen kalendáře iCal a strukturovaná data.',
  not_subscribed: 'Obec nemá objednané zpracování pomocí AI — čtou se jen kalendáře iCal a strukturovaná data.',
  runs_used_up:
    'Obec vyčerpala roční počet načtení akcí pomocí AI — čtou se jen kalendáře iCal a strukturovaná data. Další načtení objedná admin obce v Nastavení → Služby a náklady.',
} as const

/** Why the AI isn't asked — the obec not paying for it, its limit, the platform's switch, a model with no price — not the
 * source's fault: such a run is skipped, not counted as the source failing (import-events.processor). */
export const isAiHeldBack = (error: unknown): boolean =>
  error instanceof ImportAiError &&
  (error.code === 'suspended' ||
    error.code === 'disabled' ||
    error.code === 'unpriced' ||
    error.code === 'not_subscribed' ||
    error.code === 'runs_used_up' ||
    error.code === 'not_configured' ||
    // Our API key or model, not the web (lib/import/ai isConfigurationError).
    error.code === 'misconfigured')

export type AiRefusal = keyof typeof REFUSALS

/** Why the AI may not be called for the obec right now — or null when it may. A model the ledger
 * has no price for (IMPORT_AI_MODEL or IMPORT_AI_FILE_MODEL set to one usage-pricing doesn't list) would cost $0 on it and
 * hide what the imports cost us — so it isn't called at all. */
export async function aiRefusalFor(
  payload: Payload,
  municipality: { aiEnabled: boolean; suspended: boolean; runsLeft: number },
): Promise<AiRefusal | null> {
  if (municipality.suspended) return 'suspended'
  if (!municipality.aiEnabled) return 'not_subscribed'
  // The year's reads used up (lib/billing/scraping-runs) — until a bigger package or a top-up.
  if (municipality.runsLeft <= 0) return 'runs_used_up'
  if (await isAiSwitchedOff(payload)) return 'disabled'
  // Both the page model and the PDF/image one — a run may call either.
  const unpriced = importModels().filter((model) => !getUsagePricing('anthropic', model))
  if (unpriced.length > 0) {
    logger.error('Import AI model has no price', {
      event: 'import.ai_model_unpriced',
      models: unpriced,
    })
    return 'unpriced'
  }
  return null
}

/** Each AI call's line on the ledger. */
const OPERATION_TYPES = {
  events: 'event_import',
  details: 'event_import_details',
  adapter: 'event_import_adapter',
  discovery: 'event_import_discovery',
} as const

type MeteredAi = {
  extractWithAi: (
    input: Parameters<typeof extractEventsWithAi>[0],
    context: Parameters<typeof extractEventsWithAi>[1],
  ) => ReturnType<typeof extractEventsWithAi>
  extractDetailsWithAi: typeof extractEventDetailsWithAi
  extractPosterWithAi?: typeof extractPosterDetailsWithAi
  suggestAdapterWithAi?: typeof suggestAdapterWithAi
}

/**
 * The AI of `deps`, with every call written to the ledger against `attribution` (and added to
 * `totals`). Refused (`refusal`) it isn't called at all — the import goes on with what needs no AI.
 * Once the run's input tokens reach `maxInputTokens` (Balíčky služeb: "max. 60 000 vstupních tokenů
 * na běh") no further call is made: the run stops with `token_cap` and the platform is told.
 */
export function meterAi<D extends MeteredAi>(
  deps: D,
  payload: Payload,
  attribution: UsageAttribution,
  {
    refusal,
    totals,
    maxInputTokens = Infinity,
    spentBefore = 0,
  }: {
    refusal: AiRefusal | null
    totals: UsageTotals
    maxInputTokens?: number
    /** Input tokens the earlier attempts of the same job already used — a retry doesn't start the
     * run's cap afresh. */
    spentBefore?: number
  },
): D {
  const meter: AiMeter = async (call) => {
    const usage = {
      kind: 'tokens' as const,
      inputTokens: call.inputTokens,
      outputTokens: call.outputTokens,
      cachedInputTokens: call.cachedInputTokens,
    }
    totals.aiCalls++
    totals.inputTokens += call.inputTokens
    totals.outputTokens += call.outputTokens
    totals.costUsd += computeUsageCost(usage, getUsagePricing('anthropic', call.model))?.costUsd ?? 0
    await recordUsageEvent(payload, {
      municipalityId: attribution.municipality,
      organizationId: attribution.organization,
      userId: attribution.user,
      eventSourceId: attribution.eventSource,
      importRunId: attribution.importRun,
      provider: 'anthropic',
      model: call.model,
      operationType: OPERATION_TYPES[call.purpose],
      source: 'worker',
      status: call.status,
      requestId: call.requestId ?? undefined,
      usage,
    })
  }
  const check = () => {
    if (refusal) throw new ImportAiError(REFUSALS[refusal], refusal)
    if (spentBefore + totals.inputTokens >= maxInputTokens) throw new ImportAiError(REFUSALS.token_cap, 'token_cap')
  }
  return {
    ...deps,
    extractWithAi: async (input, context) => {
      check()
      // What's left of the cap — a file that wouldn't fit is refused before it's paid for (lib/import/ai).
      const left = maxInputTokens - spentBefore - totals.inputTokens
      return deps.extractWithAi(input, { ...context, meter, ...(Number.isFinite(left) ? { inputTokenBudget: left } : {}) })
    },
    extractDetailsWithAi: async (text, event, context) => {
      check()
      return deps.extractDetailsWithAi(text, event, { ...context, meter })
    },
    ...(deps.extractPosterWithAi
      ? {
          extractPosterWithAi: async (...[image, event, context]: Parameters<typeof extractPosterDetailsWithAi>) => {
            check()
            const left = maxInputTokens - spentBefore - totals.inputTokens
            return deps.extractPosterWithAi!(image, event, {
              ...context,
              meter,
              ...(Number.isFinite(left) ? { inputTokenBudget: left } : {}),
            })
          },
        }
      : {}),
    ...(deps.suggestAdapterWithAi
      ? {
          suggestAdapterWithAi: async (...[skeleton, events, context]: Parameters<typeof suggestAdapterWithAi>) => {
            check()
            return deps.suggestAdapterWithAi!(skeleton, events, { ...context, meter })
          },
        }
      : {}),
  }
}

/** What the AI has cost reading `sourceId` since the month began (Prague), in USD — every call on the
 * ledger, the failed ones' zero included. */
export async function sourceSpendThisMonthUsd(payload: Payload, sourceId: number, now: Date): Promise<number> {
  const monthStart = pragueWallTimeToIso(`${pragueToday(now).slice(0, 7)}-01`, '00:00')
  const { docs } = await payload.find({
    collection: 'usage-events',
    where: {
      and: [{ eventSource: { equals: sourceId } }, { createdAt: { greater_than_equal: monthStart } }],
    },
    select: { costUsd: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  return docs.reduce((sum, d) => sum + (d.costUsd ?? 0), 0)
}
