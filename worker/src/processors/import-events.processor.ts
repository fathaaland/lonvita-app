import type { Payload } from 'payload'

import { getImportingOrganizationIds } from '@/collections/access/import'
import { getMunicipalityAdminUserIds, getPlatformDeciders, sendNotificationToMany } from '@/collections/shared/notify'
import { ImportAiError, ImportAiUnavailableError } from '@/lib/import/ai'
import { IMPORT_LIMITS, isFullPass, isImportFileType, type SourceTrigger } from '@/lib/import/contracts'
import { ImportFetchError } from '@/lib/import/fetch'
import {
  defaultImportDeps,
  ImportReadError,
  knownEventsFor,
  loadImportContext,
  readUrl,
  storeCandidates,
  waiveRobotsFor,
  type ImportDeps,
} from '@/lib/import/pipeline'
import { deleteImportFile, downloadImportFile } from '@/lib/import/storage'
import { addDays, pragueToday } from '@/lib/import/time'
import { ADAPTER_MAX_FAILURES } from '@/lib/import/adapter'
import { aiRefusalFor, emptyTotals, isAiHeldBack, meterAi, sourceSpendThisMonthUsd, type UsageTotals } from '@/lib/import/usage'
import { sourcesWithinPackage } from '@/lib/billing/scraping'
import { checkScrapingCost } from '@/lib/billing/scraping-cost'
import { checkScrapingRunsAlerts } from '@/lib/billing/scraping-runs'
import { logger, serializeError } from '@/lib/logger'
import { breakerOpenFor } from '@/lib/circuit-breaker'
import { readOperationalSwitches } from '@/lib/operational-switches'
import { relationNumber } from '@/lib/relations'

import { getWorkerPayload } from '../runtime/payload'
import { ProviderRateLimitedError } from '../runtime/provider-errors'
import { emailQueueOverloaded } from '../runtime/shedding'

import type { ImportEventsJobData, ImportEventsJobResult } from '@/lib/queue/contracts'

type DispatchContext = {
  jobId?: string
  attemptsMade?: number
  /** Attempts the job has in total (queue options) — the last one cleans up after itself. */
  attempts?: number
}

const IMPORT_LINK = '/admin-obce?tab=import'
/** An organizer's own import page. */
const ORGANIZER_IMPORT_LINK = '/import'
const importLinkFor = (organizationId: number | null) => (organizationId ? ORGANIZER_IMPORT_LINK : IMPORT_LINK)

/** A failure the source or the input causes — said to the owner, not retried. */
const isExpected = (error: unknown) =>
  error instanceof ImportFetchError || error instanceof ImportAiError || error instanceof ImportReadError

const messageOf = (error: unknown) =>
  isExpected(error) || error instanceof ImportAiUnavailableError ? (error as Error).message : 'Zpracování se nepodařilo.'

const codeOf = (error: unknown) => (error as { code?: string }).code ?? (error instanceof Error ? error.name : 'unknown')

const countLabel = (n: number) => (n === 1 ? '1 novou akci' : n >= 2 && n <= 4 ? `${n} nové akce` : `${n} nových akcí`)

type RunStart = {
  municipality: number
  organization: number | null
  source: number | null
  trigger: SourceTrigger | 'text' | 'file'
  requestedBy: number | null
  jobId?: string
}

type RunEnd = {
  status: 'success' | 'unchanged' | 'failed' | 'skipped'
  format?: string
  error?: string
  errorCode?: string
  found?: number
  created?: number
  updated?: number
  synced?: number
  needsReview?: number
}

/** The run's own record (ImportRuns) — written first, so a crash midway still leaves it "running". */
async function startRun(payload: Payload, run: RunStart, now: Date): Promise<number | null> {
  try {
    const doc = await payload.create({
      collection: 'import-runs',
      data: { ...run, status: 'running', startedAt: now.toISOString() },
      overrideAccess: true,
    })
    return doc.id
  } catch (error) {
    logger.error('Import run not recorded', { event: 'import.run_unrecorded', ...run, ...serializeError(error) })
    return null
  }
}

async function finishRun(payload: Payload, runId: number | null, end: RunEnd, totals: UsageTotals, now: Date) {
  if (!runId) return
  await payload
    .update({
      collection: 'import-runs',
      id: runId,
      data: { ...end, ...totals, finishedAt: now.toISOString() },
      overrideAccess: true,
    })
    .catch((error) =>
      logger.error('Import run not finished', { event: 'import.run_unfinished', runId, ...serializeError(error) }),
    )
}

/**
 * Input tokens the earlier attempts of this job used — from the AI calls on the ledger (usage-events),
 * which are written as they're made, so an attempt that crashed midway counts too. A retry goes on
 * with what's left of the run's cap instead of a fresh one.
 */
async function tokensSpentByEarlierAttempts(payload: Payload, jobId: string | undefined, runId: number | null): Promise<number> {
  if (!jobId) return 0
  const earlier = await payload.find({
    collection: 'import-runs',
    where: {
      and: [
        { jobId: { equals: jobId } },
        ...(runId ? [{ id: { not_equals: runId } }] : []),
        // Job ids can come round again after a long while — only this job's attempts.
        { startedAt: { greater_than: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString() } },
      ],
    },
    select: {},
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  if (earlier.docs.length === 0) return 0
  const calls = await payload.find({
    collection: 'usage-events',
    where: { importRun: { in: earlier.docs.map((run) => run.id) } },
    select: { inputTokens: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  return calls.docs.reduce((sum, call) => sum + (call.inputTokens ?? 0), 0)
}

/** Who looks after what a source brings: the obec's admins, or the organizer whose organization it is. */
async function ownersOf(payload: Payload, source: { municipality: unknown; organization?: unknown }) {
  const organizationId = relationNumber(source.organization)
  if (!organizationId) {
    return { userIds: await getMunicipalityAdminUserIds(payload, relationNumber(source.municipality)!), link: IMPORT_LINK }
  }
  const organization = await payload
    .findByID({ collection: 'organizations', id: organizationId, depth: 0, overrideAccess: true, select: { owner: true } })
    .catch(() => null)
  const ownerId = relationNumber(organization?.owner)
  return { userIds: ownerId ? [ownerId] : [], link: ORGANIZER_IMPORT_LINK }
}

/** Whether the organization's owner still holds the organizer role where it is (access/import). */
async function organizationStillImports(payload: Payload, organizationId: number): Promise<boolean> {
  const organization = await payload
    .findByID({
      collection: 'organizations',
      id: organizationId,
      depth: 0,
      overrideAccess: true,
      select: { owner: true, deletedAt: true },
    })
    .catch(() => null)
  const ownerId = relationNumber(organization?.owner)
  if (!organization || organization.deletedAt || !ownerId) return false
  return (await getImportingOrganizationIds(payload, ownerId)).includes(String(organizationId))
}

/** A source that keeps failing is told to its owner — and past IMPORT_LIMITS.failuresBeforePause
 * switched off (processSource): a page gone for good isn't knocked on every night. */
async function noticeFailures(
  payload: Payload,
  source: { municipality: unknown; organization?: unknown; label?: string | null; url: string },
  failures: number,
  message: string,
) {
  const paused = failures === IMPORT_LIMITS.failuresBeforePause
  if (failures !== IMPORT_LIMITS.failuresBeforeNotice && !paused) return
  const { userIds, link } = await ownersOf(payload, source)
  const web = source.label || source.url
  await sendNotificationToMany(payload, userIds, {
    category: 'obec_billing',
    title: paused ? 'Zdroj akcí je pozastavený' : 'Zdroj akcí nejde načíst',
    link,
    message: paused
      ? `Web ${web} se nepodařilo načíst ${failures}× po sobě, proto ho přestáváme kontrolovat: ${message} Až bude web v pořádku, zapněte zdroj v sekci Import akcí.`
      : `Web ${web} se nepodařilo načíst už ${failures}× po sobě: ${message} Zkontrolujte adresu v sekci Import akcí.`,
  }).catch((error) =>
    logger.warn('Import failure notice not sent', { event: 'import.failure_notice_failed', ...serializeError(error) }),
  )
}

/** The platform's admins hear of a run the token cap stopped — they check the source in the run log. */
async function reportTokenCap(
  payload: Payload,
  source: { id: number; url: string; label?: string | null },
  municipalityId: number,
  totals: UsageTotals,
  cap: number,
  reason: string,
): Promise<void> {
  logger.warn('Import run stopped at the token cap', {
    event: 'import.token_cap',
    sourceId: source.id,
    municipalityId,
    inputTokens: totals.inputTokens,
    cap,
  })
  try {
    const { userIds } = await getPlatformDeciders(payload)
    await sendNotificationToMany(payload, userIds, {
      category: 'obec_billing',
      title: 'Scraping: běh zastaven limitem tokenů',
      link: `/superadmin/obce/${municipalityId}`,
      message:
        totals.inputTokens > 0
          ? `Zdroj ${source.label || source.url} spotřeboval ${totals.inputTokens.toLocaleString('cs-CZ')} vstupních tokenů (limit ${cap.toLocaleString('cs-CZ')}) a běh se zastavil. Zkontrolujte ho v logu běhů obce.`
          : `Zdroj ${source.label || source.url} se nenačetl: ${reason} Zkontrolujte ho v logu běhů obce.`,
    })
  } catch (error) {
    logger.warn('Token cap report not sent', { event: 'import.token_cap_report_failed', ...serializeError(error) })
  }
}

/** One report per this long, however many sources hit the same broken key — not one per source. */
const MISCONFIGURED_REPORT_EVERY_MS = 6 * 60 * 60 * 1000

/** The platform's admins hear that the AI key or model is broken (lib/import/ai isConfigurationError)
 * — once while it lasts, not once per source: every source of every obec fails alike meanwhile. */
async function reportAiMisconfigured(payload: Payload, runId: number | null, now: Date): Promise<void> {
  logger.error('Import AI misconfigured — check ANTHROPIC_API_KEY and IMPORT_AI_MODEL', { event: 'import.ai_misconfigured' })
  try {
    const recent = await payload.count({
      collection: 'import-runs',
      where: {
        and: [
          { errorCode: { equals: 'misconfigured' } },
          { startedAt: { greater_than: new Date(now.getTime() - MISCONFIGURED_REPORT_EVERY_MS).toISOString() } },
          ...(runId ? [{ id: { not_equals: runId } }] : []),
        ],
      },
      overrideAccess: true,
    })
    if (recent.totalDocs > 0) return
    const { userIds } = await getPlatformDeciders(payload)
    await sendNotificationToMany(payload, userIds, {
      category: 'obec_billing',
      title: 'Scraping: AI klíč nebo model nefunguje',
      link: '/superadmin',
      message:
        'Anthropic API odmítá volání importu (neplatný klíč, chybějící oprávnění nebo neexistující model). Zkontrolujte ANTHROPIC_API_KEY a IMPORT_AI_MODEL u workeru. Zdroje obcí se do té doby nepočítají jako chybné.',
    })
  } catch (error) {
    logger.warn('AI misconfiguration report not sent', {
      event: 'import.ai_misconfigured_report_failed',
      ...serializeError(error),
    })
  }
}

async function processSource(
  payload: Payload,
  data: Extract<ImportEventsJobData, { kind: 'source' }>,
  deps: ImportDeps,
  context: DispatchContext,
  isLastAttempt: boolean,
): Promise<ImportEventsJobResult> {
  const trigger: SourceTrigger = data.trigger ?? 'daily'
  const source = await payload
    .findByID({ collection: 'event-sources', id: data.sourceId, depth: 0, overrideAccess: true })
    .catch(() => null)
  if (!source || !source.enabled) return { found: 0, created: 0, updated: 0, skipped: 'source_gone_or_disabled' }
  const municipalityId = relationNumber(source.municipality)!
  // An organizer's source: read for their organization, on the obec's package like the obec's own —
  // while they still organize there. One whose role (or organization) is gone is switched off.
  const organizationId = relationNumber(source.organization)
  if (organizationId && !(await organizationStillImports(payload, organizationId))) {
    await payload
      .update({ collection: 'event-sources', id: source.id, data: { enabled: false, queuedAt: null }, overrideAccess: true })
      .catch(() => {})
    logger.info('Import source of an organizer who no longer organizes there, switched off', {
      event: 'import.source_owner_gone',
      sourceId: source.id,
      municipalityId,
    })
    return { found: 0, created: 0, updated: 0, skipped: 'owner_gone' }
  }
  const importContext = await loadImportContext(payload, municipalityId)
  if (!importContext) return { found: 0, created: 0, updated: 0, skipped: 'municipality_gone' }
  // Where the AI may be used (the obec pays for scraping), only the sources its
  // package covers are read — its organizers' counted in — whoever asked (the weekly slot, "Projít teď", a source switched back
  // on); one left switched on past a smaller package waits (lib/billing/scraping). Without the AI
  // (not subscribed, suspended) a read costs nothing — iCal and schema.org only — and isn't capped.
  if (importContext.aiEnabled && !(await sourcesWithinPackage(payload, municipalityId)).has(source.id)) {
    logger.info('Import source outside the package, not read', {
      event: 'import.source_outside_package',
      sourceId: source.id,
      municipalityId,
    })
    return { found: 0, created: 0, updated: 0, skipped: 'outside_package' }
  }

  const now = deps.now()
  const runAt = now.toISOString()
  const requestedBy = relationNumber(data.requestedBy)
  const runId = await startRun(
    payload,
    { municipality: municipalityId, organization: organizationId, source: source.id, trigger, requestedBy, jobId: context.jobId },
    now,
  )
  const totals = emptyTotals()
  // A suspended obec takes nothing new on — not even the free iCal / schema.org read. On the record,
  // so its admins see why nothing came in.
  if (importContext.suspended) {
    await finishRun(
      payload,
      runId,
      { status: 'skipped', error: 'Služby obce jsou pozastavené.', errorCode: 'suspended' },
      totals,
      deps.now(),
    )
    logger.info('Import source of a suspended obec, not read', {
      event: 'import.source_obec_suspended',
      sourceId: source.id,
      municipalityId,
    })
    return { found: 0, created: 0, updated: 0, skipped: 'obec_suspended' }
  }
  const metered = meterAi(
    // The source's owner runs the web and let us past its robots.txt (EventSources.ignoreRobots).
    source.ignoreRobots ? waiveRobotsFor(deps, source.url) : deps,
    payload,
    // A scheduled pass has nobody asking — it's the one who added the source whose usage it is.
    {
      municipality: municipalityId,
      organization: organizationId,
      user: requestedBy ?? relationNumber(source.createdBy),
      eventSource: source.id,
      importRun: runId,
    },
    {
      refusal: await aiRefusalFor(payload, importContext),
      totals,
      maxInputTokens: importContext.maxInputTokensPerRun,
      spentBefore: (context.attemptsMade ?? 0) > 0 ? await tokensSpentByEarlierAttempts(payload, context.jobId, runId) : 0,
    },
  )
  // The panel shows it being read (ImportPanel) until one of the updates below clears it.
  await payload
    .update({
      collection: 'event-sources',
      id: source.id,
      data: { runningSince: runAt, queuedAt: null },
      overrideAccess: true,
    })
    .catch(() => {})

  // Only the next weeks (IMPORT_LIMITS.sourceWindowDays) — each pass takes what came into the window.
  const until = addDays(pragueToday(now), IMPORT_LIMITS.sourceWindowDays)
  // What the obec already has in the window is confirmed by the AI, not read (and taken in) again.
  const known = await knownEventsFor(payload, { municipalityId, organizationId, until, now })
  const aiContext = { ...importContext.aiContext, until, known }

  // The source's learned adapter (lib/import/adapter) — tried before the AI; a new one asked for after
  // an AI read while the source hasn't failed with adapters too often.
  const adapterFailures = source.adapterFailures ?? 0
  const adapterOptions = { adapter: source.adapter, learnAdapter: !source.adapter && adapterFailures < ADAPTER_MAX_FAILURES }
  try {
    const read = await readUrl(
      source.url,
      // A full pass reads the page whether it changed or not.
      isFullPass(trigger)
        ? { aiContext, ...adapterOptions }
        : {
            previousHash: source.lastContentHash,
            aiContext,
            previous: {
              format: source.format,
              validators: { etag: source.etag ?? null, lastModified: source.lastModified ?? null },
            },
            ...adapterOptions,
          },
      metered,
    )
    // What became of the adapter: used — its failures forgotten; learned — the new one kept; failed or
    // not learned — dropped, one failure more (lib/import/adapter self-healing).
    const adapterUpdate = read.adapter?.learned
      ? { adapter: read.adapter.learned, adapterVerifiedAt: runAt, adapterFailures: 0 }
      : read.adapter?.used
        ? adapterFailures > 0
          ? { adapterFailures: 0 }
          : {}
        : read.adapter?.failed || read.adapter?.learned === null
          ? { ...(read.adapter.failed ? { adapter: null } : {}), adapterFailures: adapterFailures + 1 }
          : {}
    const stored = read.unchanged
      ? { created: 0, updated: 0, createdIds: [], synced: 0, needsReview: 0 }
      : await storeCandidates(
          payload,
          {
            municipality: importContext.municipality,
            events: read.events,
            origin: 'source',
            originLabel: source.url,
            sourceId: source.id,
            requestedBy: null,
            organizationId,
            until,
            fullPass: isFullPass(trigger),
            format: read.format,
            // Posters are the run's priciest part — read while the source's month is within its
            // budget (about 50 Kč); its pages' text always is.
            readPosters: (await sourceSpendThisMonthUsd(payload, source.id, now)) < IMPORT_LIMITS.posterMonthlyUsdPerSource,
          },
          metered,
        )
    await payload.update({
      collection: 'event-sources',
      id: source.id,
      data: {
        format: read.format,
        lastRunAt: runAt,
        lastSuccessAt: runAt,
        lastError: null,
        lastErrorCode: null,
        consecutiveFailures: 0,
        runningSince: null,
        lastContentHash: read.contentHash,
        etag: read.validators?.etag ?? null,
        lastModified: read.validators?.lastModified ?? null,
        ...adapterUpdate,
        ...(read.unchanged ? {} : { lastFoundCount: read.events.length }),
      },
      overrideAccess: true,
    })
    const owners = stored.created + stored.synced + stored.needsReview > 0 ? await ownersOf(payload, source) : null
    if (owners && stored.created > 0) {
      await sendNotificationToMany(payload, owners.userIds, {
        category: 'obec_requests',
        title: 'Nové akce k převzetí',
        link: owners.link,
        message: `Na webu ${source.label || source.url} jsme našli ${countLabel(stored.created)}. Zkontrolujte je a převezměte v sekci Import akcí.`,
      })
    }
    if (owners && stored.synced + stored.needsReview > 0) {
      const parts = [
        stored.synced > 0 ? `upraveno podle webu: ${stored.synced}` : null,
        stored.needsReview > 0 ? `ke kontrole: ${stored.needsReview}` : null,
      ].filter(Boolean)
      await sendNotificationToMany(payload, owners.userIds, {
        category: 'obec_requests',
        title: 'Změny u převzatých akcí',
        link: owners.link,
        message: `Na webu ${source.label || source.url} se změnily akce, které už jsou v Lonvitě (${parts.join(', ')}). Přihlášené o úpravách informujeme sami.`,
      })
    }
    await finishRun(
      payload,
      runId,
      {
        status: read.unchanged ? 'unchanged' : 'success',
        format: read.format,
        found: read.events.length,
        created: stored.created,
        updated: stored.updated,
        synced: stored.synced,
        needsReview: stored.needsReview,
      },
      totals,
      deps.now(),
    )
    return {
      found: read.events.length,
      created: stored.created,
      updated: stored.updated,
      ...(read.unchanged ? { skipped: 'unchanged' } : {}),
    }
  } catch (error) {
    if (codeOf(error) === 'token_cap') {
      // The technical safety net (Balíčky služeb: "běh se zastaví a superadmin dostane hlášení") — the
      // run stops; not the web's fault, so no failure counted and the fingerprint is left as it was.
      await payload.update({
        collection: 'event-sources',
        id: source.id,
        data: { lastRunAt: runAt, lastError: messageOf(error), lastErrorCode: 'token_cap', runningSince: null },
        overrideAccess: true,
      })
      await finishRun(payload, runId, { status: 'failed', error: messageOf(error), errorCode: 'token_cap' }, totals, deps.now())
      await reportTokenCap(payload, source, municipalityId, totals, importContext.maxInputTokensPerRun, messageOf(error))
      return { found: 0, created: 0, updated: 0, skipped: 'token_cap' }
    }
    if (error instanceof ImportAiUnavailableError) {
      // The AI provider, not the web — tried again by the queue, and never counted against the source.
      // Out of attempts, the run is skipped; the next scheduled pass reads it.
      await finishRun(
        payload,
        runId,
        { status: isLastAttempt ? 'skipped' : 'failed', error: error.message, errorCode: error.code },
        totals,
        deps.now(),
      )
      if (!isLastAttempt) throw error
      await payload
        .update({
          collection: 'event-sources',
          id: source.id,
          data: { lastRunAt: runAt, lastError: error.message, lastErrorCode: error.code, runningSince: null },
          overrideAccess: true,
        })
        .catch(() => {})
      logger.warn('Event source not read — AI unavailable', {
        event: 'import.source_ai_unavailable',
        sourceId: source.id,
        status: error.status,
      })
      return { found: 0, created: 0, updated: 0, skipped: 'ai_unavailable' }
    }
    if (isAiHeldBack(error)) {
      // The obec's package, the platform's switch — not the web's fault: no failure counted, nobody
      // told the web is broken, and the page's fingerprint is left as it was, so the next pass the AI
      // may read it again reads it.
      await payload.update({
        collection: 'event-sources',
        id: source.id,
        data: { lastRunAt: runAt, lastError: messageOf(error), lastErrorCode: codeOf(error), runningSince: null },
        overrideAccess: true,
      })
      await finishRun(
        payload,
        runId,
        { status: 'skipped', error: messageOf(error), errorCode: codeOf(error) },
        totals,
        deps.now(),
      )
      if (codeOf(error) === 'misconfigured') await reportAiMisconfigured(payload, runId, deps.now())
      logger.info('Event source not read by the AI', {
        event: 'import.source_ai_held_back',
        sourceId: source.id,
        code: codeOf(error),
      })
      return { found: 0, created: 0, updated: 0, skipped: 'ai_held_back' }
    }
    // A failure the queue retries is one failure, counted on its last attempt — not one per attempt.
    if (!isExpected(error) && !isLastAttempt) {
      await finishRun(payload, runId, { status: 'failed', error: messageOf(error), errorCode: codeOf(error) }, totals, deps.now())
      throw error
    }
    const failures = (source.consecutiveFailures ?? 0) + 1
    const pause = failures >= IMPORT_LIMITS.failuresBeforePause
    await payload.update({
      collection: 'event-sources',
      id: source.id,
      data: {
        lastRunAt: runAt,
        lastError: messageOf(error),
        lastErrorCode: codeOf(error),
        consecutiveFailures: failures,
        runningSince: null,
        ...(pause ? { enabled: false } : {}),
      },
      overrideAccess: true,
    })
    await noticeFailures(payload, source, failures, messageOf(error))
    await finishRun(payload, runId, { status: 'failed', error: messageOf(error), errorCode: codeOf(error) }, totals, deps.now())
    if (!isExpected(error)) throw error
    logger.warn('Event source not read', { event: 'import.source_failed', sourceId: source.id, ...serializeError(error) })
    return { found: 0, created: 0, updated: 0, skipped: 'read_failed' }
  }
}

/** A pasted program or an uploaded file — read once, and whoever sent it hears how it went. */
async function processManual(
  payload: Payload,
  data: Extract<ImportEventsJobData, { kind: 'text' | 'file' }>,
  deps: ImportDeps,
  context: DispatchContext,
  isLastAttempt: boolean,
): Promise<ImportEventsJobResult> {
  const what = data.kind === 'text' ? 've vloženém textu' : `v souboru „${data.fileName}“`
  const organizationId = relationNumber(data.organizationId)
  const importLink = importLinkFor(organizationId)
  const notify = (title: string, message: string, link?: string) =>
    sendNotificationToMany(payload, [data.requestedBy], { category: 'obec_requests', title, message, link })

  const importContext = await loadImportContext(payload, data.municipalityId)
  if (!importContext) return { found: 0, created: 0, updated: 0, skipped: 'municipality_gone' }

  const now = deps.now()
  const municipalityId = importContext.municipality.id
  const requestedBy = Number(data.requestedBy)
  const runId = await startRun(
    payload,
    {
      municipality: municipalityId,
      organization: organizationId,
      source: null,
      trigger: data.kind,
      requestedBy,
      jobId: context.jobId,
    },
    now,
  )
  const totals = emptyTotals()
  const metered = meterAi(
    deps,
    payload,
    { municipality: municipalityId, organization: organizationId, user: requestedBy, importRun: runId },
    {
      refusal: await aiRefusalFor(payload, importContext),
      totals,
      maxInputTokens: importContext.maxInputTokensPerRun,
      spentBefore: (context.attemptsMade ?? 0) > 0 ? await tokensSpentByEarlierAttempts(payload, context.jobId, runId) : 0,
    },
  )

  let succeeded = false
  try {
    if (!deps.aiAvailable()) throw new ImportReadError('AI čtení není zapnuté — import z textu a souborů teď nejde.')
    // A program pasted (or uploaded) again, or overlapping one read before: what's known isn't
    // written out, nor taken in, twice.
    const now = deps.now()
    const aiContext = {
      ...importContext.aiContext,
      known: await knownEventsFor(payload, {
        municipalityId,
        organizationId,
        until: addDays(pragueToday(now), IMPORT_LIMITS.horizonDays),
        now,
      }),
    }
    const events =
      data.kind === 'text'
        ? await metered.extractWithAi({ kind: 'text', text: data.text, sourceUrl: null }, aiContext)
        : isImportFileType(data.mimeType)
          ? await metered.extractWithAi(
              {
                kind: 'file',
                data: await downloadImportFile(data.fileKey, data.mimeType),
                mimeType: data.mimeType,
                fileName: data.fileName,
              },
              aiContext,
            )
          : []
    const stored = await storeCandidates(
      payload,
      {
        municipality: importContext.municipality,
        events,
        origin: data.kind,
        originLabel: data.kind === 'file' ? data.fileName : null,
        sourceId: null,
        requestedBy,
        organizationId,
      },
      metered,
    )
    succeeded = true
    if (stored.created > 0) {
      await notify(
        'Nové akce k převzetí',
        `${what[0].toUpperCase()}${what.slice(1)} jsme našli ${countLabel(stored.created)}. Zkontrolujte je a převezměte v sekci Import.`,
        importLink,
      )
    } else {
      await notify(
        'Import nenašel nové akce',
        `${what[0].toUpperCase()}${what.slice(1)} jsme nenašli žádné nové nadcházející akce.`,
        importLink,
      )
    }
    await finishRun(
      payload,
      runId,
      { status: 'success', found: events.length, created: stored.created, updated: stored.updated },
      totals,
      deps.now(),
    )
    return { found: events.length, created: stored.created, updated: stored.updated }
  } catch (error) {
    await finishRun(payload, runId, { status: 'failed', error: messageOf(error), errorCode: codeOf(error) }, totals, deps.now())
    if (codeOf(error) === 'misconfigured') await reportAiMisconfigured(payload, runId, deps.now())
    if (!isExpected(error) && !isLastAttempt) throw error
    logger.warn('Manual import failed', { event: 'import.manual_failed', kind: data.kind, ...serializeError(error) })
    await notify('Import se nepodařil', `Akce ${what} se nepodařilo načíst: ${messageOf(error)}`, importLink)
    return { found: 0, created: 0, updated: 0, skipped: 'read_failed' }
  } finally {
    if (data.kind === 'file' && (succeeded || isLastAttempt)) {
      await deleteImportFile(data.fileKey).catch((error) =>
        logger.warn('Import file not removed', {
          event: 'import.file_cleanup_failed',
          key: data.fileKey,
          ...serializeError(error),
        }),
      )
    }
  }
}

/**
 * Reads one input into EventImportCandidates (lib/import/pipeline). Every run is on the record
 * (ImportRuns) and every AI call on the usage-events ledger, counted against the obec — an
 * organizer's with their organization too, so the obec sees who used its package (lib/import/usage). A source's outcome is also written on the source (its owner sees it next to
 * it), and its owners hear about new events; a pasted program or file is answered to whoever sent
 * it. What the source or the input causes — unreachable, forbidden by robots.txt, unreadable, over
 * the obec's AI budget — isn't retried; anything else is, by the queue.
 */
export const processImportEventsJob = async (
  data: ImportEventsJobData,
  context: DispatchContext = {},
  deps: ImportDeps = defaultImportDeps(),
): Promise<ImportEventsJobResult> => {
  const payload = await getWorkerPayload()
  // Paused by the platform (globals/OperationalSwitches). A scheduled check of a source is skipped —
  // the next one comes anyway. Someone's pasted program or file must not be lost: it waits, and the
  // heavy queue with it (exports included), until the switch is off again.
  if ((await readOperationalSwitches(payload)).importsPaused) {
    if (data.kind === 'source') {
      logger.info('Import skipped — paused', { event: 'import.paused', kind: data.kind, jobId: context.jobId })
      return { found: 0, created: 0, updated: 0, skipped: 'paused' }
    }
    throw new ProviderRateLimitedError('Imports paused (operational switch)', 60_000)
  }
  // A scheduled check during an e-mail backlog (runtime/shedding): skipped like a paused one — new
  // events would only add announcements to a queue that is already behind. The next check comes anyway.
  if (data.kind === 'source' && (await emailQueueOverloaded())) {
    logger.info('Import skipped — e-mail queue backlog', { event: 'import.shed', kind: data.kind, jobId: context.jobId })
    return { found: 0, created: 0, updated: 0, skipped: 'shed' }
  }
  // The AI failing again and again (lib/circuit-breaker): the queue waits it out instead of running
  // jobs that would each fail and spend an attempt.
  const aiOpenFor = await breakerOpenFor('anthropic')
  if (aiOpenFor > 0) throw new ProviderRateLimitedError('AI circuit breaker open', aiOpenFor)
  const isLastAttempt = (context.attemptsMade ?? 0) + 1 >= (context.attempts ?? 3)
  let result: ImportEventsJobResult
  try {
    result =
      data.kind === 'source'
        ? await processSource(payload, data, deps, context, isLastAttempt)
        : await processManual(payload, data, deps, context, isLastAttempt)
  } finally {
    // The job's browser, when a page needed one (lib/import/browser).
    await deps.release?.().catch(() => {})
  }
  logger.info('Events imported', { event: 'import.finished', kind: data.kind, jobId: context.jobId, ...result })
  // The platform's watch on what the AI costs (lib/billing/scraping-cost) — tells, never blocks.
  const municipalityId =
    data.kind === 'source'
      ? relationNumber(
          (
            await payload
              .findByID({
                collection: 'event-sources',
                id: data.sourceId,
                depth: 0,
                overrideAccess: true,
                select: { municipality: true },
              })
              .catch(() => null)
          )?.municipality,
        )
      : Number(data.municipalityId)
  if (municipalityId) {
    await checkScrapingCost(payload, municipalityId, deps.now())
    // 80 / 100 % of the year's reads — its admins are told (lib/billing/scraping-runs).
    await checkScrapingRunsAlerts(payload, municipalityId, deps.now())
  }
  return result
}
