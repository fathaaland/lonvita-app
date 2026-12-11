import type { Payload } from 'payload'

import { recordUsageEvent } from '@/lib/usage/record-usage'

import { pickEventsPageWithAi, type AiMeter } from './ai'
import { discoverSources, type DiscoveredSource } from './discover'
import { assertRobotsAllow, fetchPublic, type FetchedResource, type RobotsCache } from './fetch'
import { loadImportContext } from './pipeline'
import { aiRefusalFor } from './usage'

/** A request someone waits on in the browser — shorter than a worker's read. */
const DISCOVER_FETCH_TIMEOUT_MS = 8_000
/** What a page may weigh here — a sitemap of a big web included. */
const DISCOVER_MAX_BYTES = 2 * 1024 * 1024

export type DiscoverOverrides = {
  fetchUrl?: (url: string) => Promise<FetchedResource>
  pickEventsPage?: typeof pickEventsPageWithAi
  now?: () => Date
}

/**
 * lib/import/discover for an obec (or its organizer): the public internet with robots.txt respected,
 * and the AI's pick — only where the obec may use the AI at all — on the usage ledger as
 * `event_import_discovery`, with no import run: never one of the obec's yearly reads
 * (lib/billing/scraping-runs). Running out of reads doesn't stop it either.
 */
export async function discoverSourcesFor(
  payload: Payload,
  url: string,
  { municipalityId, organizationId, userId }: { municipalityId: number; organizationId: number | null; userId: number | null },
  overrides: DiscoverOverrides = {},
): Promise<DiscoveredSource[]> {
  const robots: RobotsCache = new Map()
  const fetchUrl =
    overrides.fetchUrl ??
    (async (target: string) => {
      await assertRobotsAllow(target, robots)
      return fetchPublic(target, {
        timeoutMs: DISCOVER_FETCH_TIMEOUT_MS,
        maxBytes: DISCOVER_MAX_BYTES,
        beforeRedirect: (next) => assertRobotsAllow(next, robots),
      })
    })

  const context = await loadImportContext(payload, municipalityId)
  const refusal = context ? await aiRefusalFor(payload, context) : 'not_subscribed'
  const aiAllowed = Boolean(context) && (refusal === null || refusal === 'runs_used_up')
  const pick = overrides.pickEventsPage ?? pickEventsPageWithAi
  const meter: AiMeter = async (call) => {
    await recordUsageEvent(payload, {
      municipalityId,
      organizationId,
      userId,
      provider: 'anthropic',
      model: call.model,
      operationType: 'event_import_discovery',
      source: 'api',
      status: call.status,
      requestId: call.requestId ?? undefined,
      usage: {
        kind: 'tokens',
        inputTokens: call.inputTokens,
        outputTokens: call.outputTokens,
        cachedInputTokens: call.cachedInputTokens,
      },
    })
  }

  return discoverSources(url, {
    fetchUrl,
    now: overrides.now ?? (() => new Date()),
    ...(aiAllowed && context
      ? { pickWithAi: (links) => pick(links, { municipalityName: context.municipality.name, meter }) }
      : {}),
  })
}
