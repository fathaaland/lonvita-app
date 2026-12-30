import type {
  Access,
  CollectionAfterChangeHook,
  CollectionBeforeChangeHook,
  CollectionBeforeDeleteHook,
  CollectionBeforeReadHook,
  CollectionBeforeValidateHook,
  CollectionConfig,
  Field,
  FieldAccess,
  Payload,
} from 'payload'
import { APIError } from 'payload'

import { getAdministeredMunicipalityIds } from './access/shared'
import { ensureMunicipalityOrganization, findMunicipalityOrganizationId } from './Organizations'
import { auditDeletion, writeAuditLog } from './shared/auditLog'
import { notDeleted } from './shared/softDelete'
import { escapeHtml, getMunicipalityAdminUserIds, sendNotificationToMany } from './shared/notify'
import { PACKAGE_KEYS, PACKAGE_LABELS } from '@/lib/billing/catalog'
import { invalidateReferenceOnChange, invalidateReferenceOnDelete } from '@/lib/cache/hooks'
import {
  BILLING_STATUSES,
  BILLING_STATUS_LABELS,
  NEW_OBEC_PAYMENT_DAYS,
  READ_ONLY_MESSAGE,
  billingStatusOf,
  nextBillingStepAt,
  servicesHeld,
  type BillingStatus,
} from '@/lib/billing/status'
import { deferredUntilCommit } from '@/lib/after-commit'
import { getBillingCatalog } from '@/lib/billing/catalog'
import { licenceQuote } from '@/lib/billing/licence-price'
import { licencePeriodOf } from '@/lib/billing/period'
import { guardReadOnlyObec } from './shared/readOnlyObec'
import { isForceDelete } from './shared/forceDelete'

/** A municipality, once founded, can't be founded again — matched case-insensitively/trimmed
 * so "Blansko" and "blansko " are treated as the same obec (brief item 1: superadmin shouldn't
 * be able to re-create an obec that already exists). */
const preventDuplicateName: CollectionBeforeValidateHook = async ({ data, req, operation, originalDoc }) => {
  if (!data?.name) return data

  const name = data.name.trim()
  if (operation === 'update' && originalDoc?.name?.trim().toLowerCase() === name.toLowerCase()) {
    return data
  }

  // `like` is Postgres ILIKE (case-insensitive contains) — narrows the candidates; the exact
  // (trimmed, case-insensitive) comparison below rules out unrelated partial matches.
  const candidates = await req.payload.find({
    collection: 'municipalities',
    where: { name: { like: name } },
    depth: 0,
    limit: 50,
    overrideAccess: true,
  })
  const duplicate = candidates.docs.some(
    (doc) => doc.name.trim().toLowerCase() === name.toLowerCase() && doc.id !== originalDoc?.id,
  )
  if (duplicate) {
    throw new Error(`Obec „${name}“ už existuje.`)
  }

  return { ...data, name }
}

/** Every obec runs its own events as its organization (Organizations, type "municipality") —
 * founded with it, and renamed along with it unless its admins gave it a name of its own. */
const syncMunicipalityOrganization: CollectionAfterChangeHook = async ({ doc, previousDoc, operation, req }) => {
  if (operation === 'create') {
    await ensureMunicipalityOrganization(req, doc.id)
    return doc
  }
  if (!previousDoc?.name || previousDoc.name === doc.name) return doc
  const organizationId = await findMunicipalityOrganizationId(req, doc.id)
  if (organizationId === null) {
    await ensureMunicipalityOrganization(req, doc.id)
    return doc
  }
  const organization = await req.payload.findByID({
    collection: 'organizations',
    id: organizationId,
    depth: 0,
    overrideAccess: true,
    req,
  })
  if (organization.name === previousDoc.name) {
    await req.payload.update({
      collection: 'organizations',
      id: organizationId,
      data: { name: doc.name },
      overrideAccess: true,
      req,
    })
  }
  return doc
}

/**
 * Deleting an obec takes everything that belonged to it along — its events (each with its
 * registrations, photos and invitations, Events cleanupEventRelations), roles, organizations,
 * requests, complaints, pool invitations and areas; every one of them points at the obec through a
 * NOT NULL column. Its residents keep their accounts, "bez obce" (the database clears their
 * profile's obec). Refused while an event ahead still stands — cancelling it tells the people
 * signed up, a deleted obec wouldn't. Quietly otherwise: `deletingMunicipality` keeps the hooks
 * from telling anyone their role or event went.
 */
const deleteMunicipalityData: CollectionBeforeDeleteHook = async ({ id, req }) => {
  const { payload } = req
  // Every delete below is `where municipality = id` — without a real id the condition could be dropped
  // and the delete would take every obec's rows.
  if (!(Number(id) > 0)) throw new APIError('Obec nemá platné ID — nic se nesmazalo.', 400)
  const upcoming = await payload.count({
    collection: 'events',
    where: {
      and: [
        { municipality: { equals: id } },
        { status: { not_equals: 'cancelled' } },
        notDeleted,
        { dateTime: { greater_than: new Date().toISOString() } },
      ],
    },
    overrideAccess: true,
    req,
  })
  // The superadmin's force delete takes them along — quietly, like the rest of the obec's events.
  if (upcoming.totalDocs > 0 && !isForceDelete(req)) {
    throw new APIError(
      `Obec má ${upcoming.totalDocs} nadcházejících akcí. Nejdřív je zrušte (přihlášení se to dozvědí), potom půjde obec smazat.`,
      400,
    )
  }

  const context = { deletingMunicipality: true }
  const ofObec = { municipality: { equals: id } }
  // Sequential — one transaction (`req`). Events first: the requests and complaints point at them too.
  await payload.delete({ collection: 'events', where: ofObec, overrideAccess: true, context, req })
  for (const collection of [
    'organizer-requests',
    'co-organizing-requests',
    'event-deletion-requests',
    'review-complaints',
    'pool-invitations',
    'resident-messages',
    // Candidates and runs point at the sources — they go first.
    'event-import-candidates',
    'import-runs',
    'event-sources',
    'user-roles',
    // Its monthly user counts (billing) — the obec is gone, so are they.
    'active-user-snapshots',
  ] as const) {
    await payload.delete({ collection, where: ofObec, overrideAccess: true, context, req })
  }
  // The obec's own organization last — the others' cleanup no longer finds anything to do.
  const municipalityOrganizationId = await findMunicipalityOrganizationId(req, id)
  await payload.delete({
    collection: 'organizations',
    where: municipalityOrganizationId === null ? ofObec : { and: [ofObec, { id: { not_equals: municipalityOrganizationId } }] },
    overrideAccess: true,
    context,
    req,
  })
  if (municipalityOrganizationId !== null) {
    await payload.delete({
      collection: 'organizations',
      id: municipalityOrganizationId,
      overrideAccess: true,
      context,
      req,
    })
  }
}

/** A municipality admin may update their own municipality's settings (e.g. rulesForCreation,
 * brief §3 "Nastavení" tab) — a platform admin can update any. Distinct from create/delete,
 * which stay platform-admin-only (founding/removing an obec isn't a municipality_admin power). */
const canUpdateOwnMunicipality: Access = async ({ req }) => {
  const { user, payload } = req
  if (!user) return false
  if (user.role === 'admin') return true

  const administeredIds = await getAdministeredMunicipalityIds(payload, user.id, req)
  if (administeredIds.length === 0) return false
  return { id: { in: administeredIds } }
}

/** Set and read by the platform alone — an obec admin can update the rest of their obec. */
const platformAdmin: FieldAccess = ({ req: { user } }) => user?.role === 'admin'
const platformOnlyField = { read: platformAdmin, create: platformAdmin, update: platformAdmin }
/** Whether the obec has a service is no secret — the app leaves out what it doesn't pay for (no
 * "you'll get an SMS" without SMS); only the platform switches it. */
const serviceSwitchField = { create: platformAdmin, update: platformAdmin }
/** Part of the contract — the obec's name, centre and radius bound the licence and the import area,
 * so an obec admin reads them but only the platform changes them. */
const contractField = { create: platformAdmin, update: platformAdmin }

/**
 * What the obec has bought (Balíčky služeb, lib/billing) — the yearly licence, the SMS and scraping
 * packages, and whether it's suspended (doesn't pay: SMS and scraping stop, the community module
 * stays). Set by the platform alone in the superadmin panel; the obec's admins see their package
 * and use through /api/municipalities/:id/services, never the fields themselves.
 */
const billingFields: Field[] = [
  {
    // lib/billing/status — suspended → read-only after 30 days by itself (worker billing-status).
    name: 'billingStatus',
    type: 'select',
    defaultValue: 'active',
    options: BILLING_STATUSES.map((value) => ({ label: BILLING_STATUS_LABELS[value], value })),
    access: platformOnlyField,
    admin: { position: 'sidebar' },
  },
  {
    // When billingStatus last changed — the clock of the grace and read-only periods. Set by the hook.
    name: 'billingStatusChangedAt',
    type: 'date',
    access: platformOnlyField,
    admin: { position: 'sidebar', readOnly: true },
  },
  {
    // The platform's hand-given go-ahead to erase this obec for good once its terminated period runs
    // out: the start of the terminated stage it was given for (lib/billing/status erasureConfirmed), so
    // it holds for that stage alone. Written only by POST /api/superadmin/billing/:id/erasure — audited,
    // name typed — never by a generic update, whoever sends it.
    name: 'erasureConfirmedStage',
    type: 'date',
    access: { read: platformAdmin, create: () => false, update: () => false },
    admin: { hidden: true },
  },
  {
    // When the admins were told the obec turns read-only soon — once per suspension.
    name: 'billingWarnedAt',
    type: 'date',
    access: { read: platformAdmin, create: () => false, update: () => false },
    admin: { hidden: true },
  },
  { name: 'billingNote', type: 'textarea', access: platformOnlyField, admin: { position: 'sidebar' } },
  {
    // Paid up to (not including) this moment — set by the platform when the obec pays or renews. Past
    // it the licence year no longer turns (lib/billing/period: no new SMS quota), the obec's admins are
    // told, and once a written demand was delivered too (paymentDemandDeliveredAt), the obec is suspended by
    // itself (lib/billing/status licenceSuspendAt, worker billing-status). Never
    // empty: a new obec gets NEW_OBEC_PAYMENT_DAYS to pay (defaultLicencePaidUntil).
    name: 'licencePaidUntil',
    type: 'date',
    access: platformOnlyField,
    admin: { position: 'sidebar' },
    validate: (value: unknown) => (value ? true : 'Zadejte, do kdy má obec licenci zaplacenou.'),
  },
  {
    // The day the written demand to pay the overdue licence was delivered — without it the obec is never
    // suspended by itself (smlouva čl. 6.13). One from before licencePaidUntil no longer counts.
    name: 'paymentDemandDeliveredAt',
    type: 'date',
    access: platformOnlyField,
    admin: { position: 'sidebar' },
  },
  {
    // Which licence reminder (expiring / expired) its admins already got, and for which paid-until date.
    name: 'licenceReminderState',
    type: 'text',
    access: { read: platformAdmin, create: () => false, update: () => false },
    admin: { hidden: true },
  },
  // The licence year — the SMS quota counts within it. Empty: the calendar year.
  { name: 'licencePeriodStart', type: 'date', access: platformOnlyField, admin: { position: 'sidebar' } },
  {
    name: 'licencePeriodEnd',
    type: 'date',
    access: platformOnlyField,
    admin: { position: 'sidebar' },
    // An end on or before the start is a period nothing falls in — the obec's SMS would never count.
    validate: (value: unknown, { siblingData }: { siblingData: { licencePeriodStart?: unknown } }) => {
      const start = siblingData?.licencePeriodStart
      if (!value || !start) return true
      return new Date(value as string).getTime() > new Date(start as string).getTime()
        ? true
        : 'Konec licenčního období musí být po jeho začátku.'
    },
  },
  {
    // Inhabitants by ČSÚ on 1. 1. of the year the contract was signed (populationYear) — what the
    // licence band is (Ceník 2027). A later number counts from the next licence year (licence-tier).
    name: 'population',
    type: 'number',
    min: 0,
    max: 2_000_000,
    access: platformOnlyField,
    admin: { position: 'sidebar' },
  },
  { name: 'populationYear', type: 'number', min: 2000, max: 2100, access: platformOnlyField, admin: { position: 'sidebar' } },
  {
    // The contract (lib/billing/licence-price): signed when, for how long (2 years, or 3 with a discount),
    // a first-wave obec (implementation month, licence from the second, the first year at the floor),
    // a reference (half the implementation), the inflation the price moved by since (ČSÚ, from year 2).
    name: 'contractStart',
    type: 'date',
    access: platformOnlyField,
    admin: { position: 'sidebar' },
  },
  {
    name: 'contractYears',
    type: 'number',
    min: 1,
    max: 5,
    defaultValue: 2,
    access: platformOnlyField,
    admin: { position: 'sidebar' },
  },
  { name: 'firstWave', type: 'checkbox', defaultValue: false, access: platformOnlyField, admin: { position: 'sidebar' } },
  { name: 'referenceDiscount', type: 'checkbox', defaultValue: false, access: platformOnlyField, admin: { position: 'sidebar' } },
  {
    name: 'priceIndexPercent',
    type: 'number',
    min: 0,
    max: 100,
    access: platformOnlyField,
    admin: { position: 'sidebar' },
  },
  {
    // Why the price is under the band's floor — agreed with whom (a mikroregion, …). Without it a
    // price under the floor isn't saved (guardFloor).
    name: 'floorExceptionNote',
    type: 'textarea',
    access: platformOnlyField,
    admin: { position: 'sidebar' },
  },
  {
    // A trial (up to 3 months, not in the price list): the licence free until then. Its admins and the
    // platform are reminded TRIAL_REMIND_DAYS before the end — it may say no up to the last day.
    name: 'trialEndsAt',
    type: 'date',
    access: platformOnlyField,
    validate: validateTrialEnd,
    admin: { position: 'sidebar' },
  },
  {
    // Which trial reminder its admins already got — for which end date.
    name: 'trialReminderState',
    type: 'text',
    access: { read: platformAdmin, create: () => false, update: () => false },
    admin: { hidden: true },
  },
  {
    // The band set by hand (the contract's, an exception). Empty: by its size, plus the growth band —
    // fixed for each licence year by the billing job (licenceBilledTier).
    name: 'licenceTier',
    type: 'number',
    min: 0,
    access: platformOnlyField,
    admin: { position: 'sidebar' },
  },
  {
    // The band fixed for the licence year (lib/billing/licence-tier) — set by the daily billing job at the
    // year's start: its size, plus the growth band decided the autumn before (licenceNextTier). Nobody
    // writes it through the API; the platform sets a band by hand in licenceTier, which wins over it.
    name: 'licenceBilledTier',
    type: 'number',
    min: 0,
    access: { read: platformAdmin, create: () => false, update: () => false },
    admin: { position: 'sidebar', readOnly: true },
  },
  {
    // The licence year (LicencePeriod.key) licenceBilledTier was fixed for.
    name: 'licenceBilledTierPeriod',
    type: 'text',
    access: { read: platformAdmin, create: () => false, update: () => false },
    admin: { hidden: true },
  },
  {
    // The band decided in the autumn for the next licence year (the growth band), and that year's key —
    // written by the billing job alone, announced to the obec by 15. 11.
    name: 'licenceNextTier',
    type: 'number',
    min: 0,
    access: { read: platformAdmin, create: () => false, update: () => false },
    admin: { position: 'sidebar', readOnly: true },
  },
  {
    name: 'licenceNextTierPeriod',
    type: 'text',
    access: { read: platformAdmin, create: () => false, update: () => false },
    admin: { hidden: true },
  },
  {
    // A raised band waits for the platform (lib/billing/licence-tier decideGrowthBand): `pending` until a
    // superadmin approves or rejects it — the obec hears of it, and pays it, only once approved. A band
    // that doesn't go up is `approved` straight away.
    name: 'licenceNextTierApproval',
    type: 'select',
    options: [
      { label: 'Čeká na schválení', value: 'pending' },
      { label: 'Schváleno', value: 'approved' },
      { label: 'Zamítnuto', value: 'rejected' },
    ],
    access: { read: platformAdmin, create: () => false, update: () => false },
    admin: { position: 'sidebar', readOnly: true },
  },
  {
    // The active users that decided it (the average of the end-of-September and end-of-October snapshots).
    name: 'licenceNextTierUsers',
    type: 'number',
    min: 0,
    access: { read: platformAdmin, create: () => false, update: () => false },
    admin: { hidden: true },
  },
  // An individual yearly price instead of the band's (Žďár: 120 000).
  {
    name: 'licenceCustomYearlyCzk',
    type: 'number',
    min: 0,
    label: 'Individuální cena licence (Kč/rok bez DPH)',
    access: platformOnlyField,
    admin: { position: 'sidebar' },
  },
  // An individual one-off implementation fee instead of the price list's.
  {
    name: 'implementationFeeCzk',
    type: 'number',
    min: 0,
    label: 'Implementace (Kč bez DPH)',
    access: platformOnlyField,
    admin: { position: 'sidebar' },
  },
  {
    name: 'smsPackage',
    type: 'select',
    defaultValue: 's',
    options: PACKAGE_KEYS.map((k) => ({ label: PACKAGE_LABELS[k], value: k })),
    access: platformOnlyField,
    admin: { position: 'sidebar' },
  },
  // A yearly quota of SMS parts other than the package's.
  { name: 'smsQuotaOverride', type: 'number', min: 0, access: platformOnlyField, admin: { position: 'sidebar' } },
  {
    // Which usage alert (80 / 100 %) its admins already got, and for which licence year.
    name: 'smsAlertState',
    type: 'text',
    access: { read: platformAdmin, create: () => false, update: () => false },
    admin: { hidden: true },
  },
  {
    name: 'scrapingPackage',
    type: 'select',
    defaultValue: 's',
    options: PACKAGE_KEYS.map((k) => ({ label: PACKAGE_LABELS[k], value: k })),
    access: platformOnlyField,
    admin: { position: 'sidebar' },
  },
  // How many sources it might have — they aren't limited any more; dropped by a later migration.
  { name: 'scrapingMaxSourcesOverride', type: 'number', min: 0, access: platformOnlyField, admin: { hidden: true } },
  // The AI credit (USD) it has a licence year, other than the package's (lib/billing/ai-credit).
  { name: 'scrapingCreditUsdOverride', type: 'number', min: 0, access: platformOnlyField, admin: { position: 'sidebar' } },
  {
    // What each licence year's credit is counted by — rate, share, prices (lib/billing/credit-basis).
    // Written by the billing job alone.
    name: 'aiCreditBasis',
    type: 'json',
    access: { read: platformAdmin, create: () => false, update: () => false },
    admin: { hidden: true },
  },
  // The package counted in reads, before the credit — unused; dropped by a later migration.
  { name: 'scrapingRunsOverride', type: 'number', min: 0, access: platformOnlyField, admin: { hidden: true } },
  {
    // Which AI credit alert (80 / 100 %) its admins already got, and for which licence year.
    name: 'scrapingRunsAlertState',
    type: 'text',
    access: { read: platformAdmin, create: () => false, update: () => false },
    admin: { hidden: true },
  },
  // Retired with the weekly scan — event sources are read only when somebody asks. Kept (hidden) until
  // a later migration drops the columns (two steps: code first, then the schema).
  {
    name: 'scrapingSlotDay',
    type: 'number',
    min: 1,
    max: 7,
    defaultValue: 1,
    access: platformOnlyField,
    admin: { hidden: true },
  },
  {
    name: 'scrapingSlotHour',
    type: 'number',
    min: 0,
    max: 23,
    defaultValue: 2,
    access: platformOnlyField,
    admin: { hidden: true },
  },
  {
    name: 'scrapingFrequency',
    type: 'select',
    defaultValue: 'weekly',
    options: [
      { label: '1× týdně', value: 'weekly' },
      { label: '2× týdně', value: 'twice_weekly' },
    ],
    access: platformOnlyField,
    admin: { hidden: true },
  },
  // Input tokens one run may use, other than the price list's safety net.
  { name: 'scrapingMaxInputTokensOverride', type: 'number', min: 0, access: platformOnlyField, admin: { position: 'sidebar' } },
]

/**
 * A suspended obec (doesn't pay) has no SMS nor import, so the app mustn't promise them — but why is
 * the platform's business. Everyone but a platform admin reads both switches off; the stored values
 * stay, so lifting the suspension brings the packages back as they were. Before field access strips
 * billingStatus from the doc.
 */
const hideSuspendedServices: CollectionBeforeReadHook = ({ doc, req }) => {
  if (!servicesHeld(doc?.billingStatus) || req.user?.role === 'admin') return doc
  return { ...doc, smsEnabled: false, importAiEnabled: false }
}

/** What the floor check reads — the fields a licence price is made of. */
const PRICE_FIELDS = [
  'population',
  'licenceTier',
  'licenceCustomYearlyCzk',
  'contractStart',
  'contractYears',
  'firstWave',
  'priceIndexPercent',
  'floorExceptionNote',
] as const

/**
 * A licence price under its band's floor (Ceník 2027, internal) is saved only with the exception it was
 * agreed as (floorExceptionNote — a mikroregion, a deal with David). Checked when the platform changes
 * what the price is made of; the job writing its own fields never trips it.
 */
/** A trial is up to 3 months (interní podklad 13. 11.) — counted from the contract's start, the
 * licence period's, or today when neither is set. */
function validateTrialEnd(
  value: unknown,
  { siblingData }: { siblingData?: { contractStart?: string | null; licencePeriodStart?: string | null } },
): true | string {
  if (!value) return true
  const end = new Date(String(value))
  if (Number.isNaN(end.getTime())) return 'Neplatné datum konce zkušebního provozu.'
  const startValue = siblingData?.contractStart ?? siblingData?.licencePeriodStart
  const start = startValue ? new Date(startValue) : new Date()
  const limit = new Date(start)
  limit.setMonth(limit.getMonth() + 3)
  limit.setDate(limit.getDate() + 1)
  return end.getTime() <= limit.getTime() ? true : 'Zkušební provoz může trvat nejvýš 3 měsíce od začátku smlouvy.'
}

const guardFloor: CollectionBeforeChangeHook = async ({ data, originalDoc, req, operation }) => {
  if (!data || !req.user) return data
  if (operation === 'update' && !PRICE_FIELDS.some((f) => f in data)) return data
  const merged = { ...(originalDoc ?? {}), ...data }
  const period = licencePeriodOf(merged, new Date())
  const quote = licenceQuote(await getBillingCatalog(req.payload, req), merged, period)
  const note = typeof merged.floorExceptionNote === 'string' ? merged.floorExceptionNote.trim() : ''
  if (quote.belowFloor && !note) {
    throw new APIError(
      `Cena licence ${quote.priceCzk?.toLocaleString('cs-CZ')} Kč je pod spodní hranicí pásma (${quote.floorCzk?.toLocaleString('cs-CZ')} Kč). Uložit ji jde jen s vyplněným důvodem výjimky.`,
      400,
    )
  }
  return data
}

/** A new obec without a paid-until date gets NEW_OBEC_PAYMENT_DAYS to pay — never an unlimited licence. */
const defaultLicencePaidUntil: CollectionBeforeValidateHook = ({ data, operation }) => {
  if (operation !== 'create' || !data || data.licencePaidUntil) return data
  data.licencePaidUntil = new Date(Date.now() + NEW_OBEC_PAYMENT_DAYS * 24 * 60 * 60 * 1000).toISOString()
  return data
}

/** Starts the clock whenever the status moves (by the platform or the worker). */
const stampBillingStatusChange: CollectionBeforeChangeHook = ({ data, originalDoc, operation }) => {
  if (!data || data.billingStatus === undefined) return data
  // A new obec starts active — nothing to date until it leaves that.
  const from = operation === 'create' ? 'active' : billingStatusOf(originalDoc?.billingStatus)
  if (from !== billingStatusOf(data.billingStatus)) data.billingStatusChangedAt = new Date().toISOString()
  return data
}

/** What each status means for the obec, told to its admins when it moves there. */
const STATUS_NOTICES: Record<
  BillingStatus,
  (doc: { billingStatusChangedAt?: string | null }) => { title: string; message: string }
> = {
  active: () => ({
    title: 'Licence obce je znovu aktivní',
    message: 'Všechny služby Lonvity obci znovu běží, včetně SMS a importu akcí z webu, pokud je máte objednané.',
  }),
  suspended: (doc) => {
    const until = nextBillingStepAt('suspended', doc.billingStatusChangedAt)
    return {
      title: 'Licence obce je pozastavená',
      message:
        'Licence obce je kvůli nezaplacení pozastavená. SMS a import akcí z webu neběží, akce a přihlášky fungují dál.' +
        (until ? ` Pokud ji neobnovíte do ${pragueDate(until)}, obec přejde do režimu jen pro čtení.` : '') +
        ' Obnovu vyřídí provozovatel Lonvity.',
    }
  },
  read_only: (doc) => {
    const until = nextBillingStepAt('read_only', doc.billingStatusChangedAt)
    return {
      title: 'Obec je v režimu jen pro čtení',
      message: READ_ONLY_MESSAGE + (until ? ` Pokud licenci neobnovíte do ${pragueDate(until)}, smlouva skončí.` : ''),
    }
  },
  terminated: (doc) => {
    const erasedAt = nextBillingStepAt('terminated', doc.billingStatusChangedAt)
    return {
      title: 'Smlouva obce s Lonvitou skončila',
      message:
        'Smlouva obce s Lonvitou skončila a obec je v režimu jen pro čtení.' +
        (erasedAt
          ? ` Do ${pragueDate(erasedAt)} si v Nastavení stáhněte všechna data obce (akce, přihlášky, organizace, role). Potom se údaje obce smažou a obnovit je nepůjde.`
          : ' Stáhněte si v Nastavení všechna data obce, potom se údaje obce smažou.') +
        ' Akce, které by se konaly později, zrušíme týden předem a přihlášené o tom zpravíme. Smlouvu obnoví provozovatel Lonvity.',
    }
  },
}

/** What a resident of the obec reads when its contract ends — their account isn't the obec's. */
const residentNotice = (obecName: string, erasedAt: Date | null) => {
  const title = `Obec ${obecName} končí s Lonvitou`
  const message =
    `Obec ${obecName} přestává Lonvitu používat.` +
    (erasedAt
      ? ` Akce obce, které se konají do ${pragueDate(erasedAt)}, proběhnou, pozdější budou zrušeny a údaje o akcích obce se potom smažou.`
      : '') +
    ' Váš účet zůstává, jen už nebude patřit pod žádnou obec — domovskou obec si můžete kdykoli změnit v profilu.'
  return { title, message }
}

/** Everyone whose home obec, or the obec they volunteer in, it is. */
async function residentUserIds(payload: Payload, municipalityId: number | string): Promise<number[]> {
  const profiles = await payload.find({
    collection: 'profiles',
    where: {
      and: [
        { or: [{ municipality: { equals: municipalityId } }, { volunteerMunicipality: { equals: municipalityId } }] },
        notDeleted,
      ],
    },
    select: { user: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  return profiles.docs.map((p) => Number(typeof p.user === 'object' ? p.user?.id : p.user)).filter((id) => id > 0)
}

const pragueDate = (d: Date) => d.toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' })

const notifyBillingStatusChange: CollectionAfterChangeHook = deferredUntilCommit(async ({ doc, previousDoc, operation, req }) => {
  if (operation !== 'update') return
  const to = billingStatusOf(doc.billingStatus)
  if (billingStatusOf(previousDoc?.billingStatus) === to) return
  const adminIds = await getMunicipalityAdminUserIds(req.payload, doc.id)
  const { title, message } = STATUS_NOTICES[to](doc)
  await sendNotificationToMany(req.payload, adminIds, {
    category: 'obec_billing',
    title,
    message,
    link: '/admin-obce?tab=settings',
    email: { subject: `Lonvita: ${title}`, body: `<p>${escapeHtml(message)}</p>` },
  })
  if (to !== 'terminated') return
  const admins = new Set(adminIds.map(String))
  const residents = (await residentUserIds(req.payload, doc.id)).filter((id) => !admins.has(String(id)))
  const notice = residentNotice(doc.name, nextBillingStepAt('terminated', doc.billingStatusChangedAt))
  await sendNotificationToMany(
    req.payload,
    residents,
    {
      category: 'account',
      ...notice,
      link: '/profil',
      email: { subject: `Lonvita: ${notice.title}`, body: `<p>${escapeHtml(notice.message)}</p>` },
    },
    // The same contract end told once, even if the hook runs again.
    { jobIdPrefix: `obec-terminated-${doc.id}-${Date.parse(doc.billingStatusChangedAt ?? '') || 0}` },
  )
})

/** What the platform changed of an obec's services — on the record: who, when, from what to what. */
export const BILLING_AUDITED_FIELDS = [
  'smsEnabled',
  'importAiEnabled',
  ...billingFields
    .map((f) => ('name' in f ? f.name : ''))
    .filter(
      (n) =>
        n &&
        ![
          'smsAlertState',
          'billingStatusChangedAt',
          'billingWarnedAt',
          'erasureConfirmedStage',
          'licenceReminderState',
          'licenceBilledTierPeriod',
          'licenceNextTierPeriod',
          'licenceNextTierUsers',
          'licenceNextTierApproval',
          'trialReminderState',
          'aiCreditBasis',
        ].includes(n),
    ),
] as const

const auditBillingChange: CollectionAfterChangeHook = ({ doc, previousDoc, operation, req }) => {
  if (operation !== 'update' || !req.user) return doc
  const changes: Record<string, { from: unknown; to: unknown }> = {}
  for (const field of BILLING_AUDITED_FIELDS) {
    const from = previousDoc?.[field] ?? null
    const to = doc[field] ?? null
    if (from !== to) changes[field] = { from, to }
  }
  if (Object.keys(changes).length === 0) return doc
  writeAuditLog(req.payload, {
    action: 'municipalities.billing-change',
    actor: Number(req.user.id),
    targetCollection: 'municipalities',
    targetId: doc.id,
    municipality: doc.id,
    metadata: { changes },
    source: req,
  })
  return doc
}

export const Municipalities: CollectionConfig = {
  slug: 'municipalities',
  labels: {
    singular: 'Municipality',
    plural: 'Municipalities',
  },
  admin: {
    useAsTitle: 'name',
    defaultColumns: ['name', 'updatedAt'],
  },
  access: {
    read: () => true,
    create: ({ req: { user } }) => user?.role === 'admin',
    update: canUpdateOwnMunicipality,
    delete: ({ req: { user } }) => user?.role === 'admin',
  },
  fields: [
    {
      name: 'name',
      type: 'text',
      required: true,
      label: 'Municipality Name',
      access: contractField,
    },
    {
      name: 'description',
      type: 'textarea',
    },
    {
      name: 'lat',
      type: 'number',
      access: contractField,
      required: true,
      admin: {
        description:
          'Brief §4 "poloha je mandatory field" — plots this obec on the municipality-switcher map (brief §4/§7 "mapka jako v Projects/eduard-app").',
      },
    },
    {
      name: 'lng',
      type: 'number',
      access: contractField,
      required: true,
    },
    {
      name: 'eventRadiusKm',
      type: 'number',
      access: contractField,
      required: true,
      defaultValue: 15,
      admin: {
        description:
          'Smluvní okruh (km) kolem středu obce (lat/lng výše), ve kterém má obec a její pořadatelé pořádat akce. Aplikace ho nevynucuje — akci lze založit kdekoli; zveřejněná akce mimo okruh se ukáže na mapě obce v superadminu a pošle alert platformě. Import akcí z webu podle něj hledá místa konání.',
      },
    },
    {
      name: 'rulesForCreation',
      type: 'select',
      required: true,
      defaultValue: 'approved_organizers',
      options: [
        { label: 'Akce může zakládat pouze obec sama', value: 'municipality_only' },
        {
          label: 'Obec schvaluje každou žádost o roli organizátora (výchozí)',
          value: 'approved_organizers',
        },
      ],
      admin: {
        description:
          'Brief §3 "Pravidla pro vznik akcí" — controls who may create events for this municipality (see Events.access.create). A signed-out visitor is always read-only regardless of this setting. The former "anyone can create" option was removed for security (task 5) — an obec admin must never be able to create events outside their own obec, which an open-to-anyone mode elsewhere would have allowed.',
      },
    },
    // Whether the obec has the SMS and the scraping add-on (Balíčky služeb) — readable by all, so the
    // app promises only what it has; their packages and limits are in billingFields.
    {
      name: 'smsEnabled',
      type: 'checkbox',
      defaultValue: false,
      access: serviceSwitchField,
      admin: { position: 'sidebar' },
    },
    {
      // Off: its sources are read from iCal and schema.org only, which cost nothing.
      name: 'importAiEnabled',
      type: 'checkbox',
      defaultValue: false,
      access: serviceSwitchField,
      admin: { position: 'sidebar' },
    },
    ...billingFields,
  ],
  hooks: {
    beforeValidate: [preventDuplicateName, defaultLicencePaidUntil],
    beforeRead: [hideSuspendedServices],
    beforeOperation: [
      // Its admins editing a read-only obec's own settings are refused like any other write of theirs.
      guardReadOnlyObec({ collection: 'municipalities', operations: ['update'], municipalityOf: (r) => r.id }),
    ],
    beforeChange: [stampBillingStatusChange, guardFloor],
    afterChange: [syncMunicipalityOrganization, auditBillingChange, notifyBillingStatusChange, invalidateReferenceOnChange],
    beforeDelete: [deleteMunicipalityData],
    // Takes everything of the obec along (deleteMunicipalityData) — one entry for all of it.
    afterDelete: [invalidateReferenceOnDelete, auditDeletion<{ name?: string }>((doc) => ({ metadata: { name: doc.name } }))],
  },
  timestamps: true,
}
