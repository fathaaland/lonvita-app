import { postgresAdapter, type PostgresAdapter } from '@payloadcms/db-postgres'
import { resendAdapter } from '@payloadcms/email-resend'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { s3Storage } from '@payloadcms/storage-s3'
import { sql } from 'drizzle-orm'
import { index, uniqueIndex } from 'drizzle-orm/pg-core'
import path from 'path'
import { buildConfig, type Config, type PayloadRequest } from 'payload'
import { fileURLToPath } from 'url'
import sharp from 'sharp'

import { Users } from './collections/Users'
import { ImportSettings } from './globals/ImportSettings'
import { BillingSettings } from './globals/BillingSettings'
import { RetentionSettings } from './globals/RetentionSettings'
import { OperationalSwitches } from './globals/OperationalSwitches'
import { LegalRequirements } from './collections/LegalRequirements'
import { ActiveUserSnapshots } from './collections/ActiveUserSnapshots'
import { Media } from './collections/Media'
import { Municipalities } from './collections/Municipalities'
import { EventCategories } from './collections/EventCategories'
import { Profiles } from './collections/Profiles'
import { UserRoles } from './collections/UserRoles'
import { Events } from './collections/Events'
import { Registrations } from './collections/Registrations'
import { EventFeedback } from './collections/EventFeedback'
import { AuthIdentities } from './collections/AuthIdentities'
import { Consents } from './collections/Consents'
import { AuditLog } from './collections/AuditLog'
import { Notifications } from './collections/Notifications'
import { Favorites } from './collections/Favorites'
import { OrganizerRequests } from './collections/OrganizerRequests'
import { CoOrganizingRequests } from './collections/CoOrganizingRequests'
import { EventDeletionRequests } from './collections/EventDeletionRequests'
import { Organizations } from './collections/Organizations'
import { Exports } from './collections/Exports'
import { VolunteerInvitations } from './collections/VolunteerInvitations'
import { VolunteerRatings } from './collections/VolunteerRatings'
import { ReviewComplaints } from './collections/ReviewComplaints'
import { PoolInvitations } from './collections/PoolInvitations'
import { EventSources } from './collections/EventSources'
import { Microregions } from './collections/Microregions'
import { EventImportCandidates } from './collections/EventImportCandidates'
import { ImportRuns } from './collections/ImportRuns'
import { UsageEvents } from './collections/UsageEvents'
import { ResidentMessages } from './collections/ResidentMessages'
import { SmsMessages } from './collections/SmsMessages'
import { EmailUsage } from './collections/EmailUsage'
import { PackageOrders } from './collections/PackageOrders'
import { SystemLogs } from './collections/SystemLogs'
import { SecurityEvents } from './collections/SecurityEvents'
import { Outbox } from './collections/Outbox'
import { writeAuditLog } from './collections/shared/auditLog'
import { mediaFileUrl, mediaPublicUrl, s3ClientConfig } from './lib/s3/client'
import { logger, serializeError, setLogSink } from './lib/logger'
import { logLoginFailure } from '@/lib/logger/auth-logger'
import { MfaRequiredError } from '@/lib/auth/admin-mfa'
import { createDatabaseLogSink } from './lib/logger/db-sink'
import { databaseConnectionString } from './lib/db/connection-string'
import { handleIdlePoolErrors } from './lib/db/pool-errors'
import { installTransactionTimeouts } from './lib/db/transaction-timeouts'
import { correlationIdFromHeaders } from './lib/logger/correlation'
import { withReadBounds } from './lib/api/read-bounds'
import { withCrudLogging } from './lib/logger/collection-logger'
import { runSeed } from './lib/seed/run'
import { validateEnv, weakProductionSecrets } from './lib/env'
import { installAfterCommit } from './lib/after-commit'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

/** Where a refused attempt is itself worth an audit entry: sign-in, accounts, roles and the audit log
 * (vyhláška č. 409/2025 Sb. § 22 odst. 3 písm. a, c, d, h — "including unsuccessful attempts"). */
const REFUSALS_AUDITED = new Set(['users', 'user-roles', 'audit-log', 'municipalities'])

const auditRefusal = ({ error, req, collection }: { error: unknown; req?: PayloadRequest; collection?: string }) => {
  if (!req || !collection || !REFUSALS_AUDITED.has(collection)) return
  const status = (error as { status?: number }).status
  let pathname = ''
  try {
    pathname = new URL(req.url ?? '', 'http://localhost').pathname
  } catch {
    // no URL on a Local API call — nothing to say about where it came from
  }
  const login = pathname.endsWith('/login')
  // A wrong password (401) only on the sign-in itself; elsewhere a 401 is just an expired session.
  if (!(status === 403 || status === 423 || (status === 401 && login))) return
  writeAuditLog(req.payload, {
    action: login ? `${collection}.login` : `${collection}.denied`,
    outcome: 'failure',
    actor: req.user ? Number(req.user.id) : null,
    targetCollection: collection,
    targetId: (req.routeParams?.id as string | undefined) ?? '-',
    metadata: {
      status,
      method: req.method,
      path: pathname,
      message: error instanceof Error ? error.message : null,
    },
    source: req,
  })
}

const config = buildConfig({
  onInit: async (payload) => {
    // An idle connection dying must not crash the process (lib/db/pool-errors).
    handleIdlePoolErrors((payload.db as unknown as PostgresAdapter).pool, 'primary')

    // First: hooks may hand work to afterCommit from the very first request on.
    installAfterCommit(payload)
    // Before any request opens a transaction: each one bounded (lib/db/transaction-timeouts).
    installTransactionTimeouts(payload)

    // From here on, warnings, errors, notable events and sign-ins are kept in system-logs and
    // security-events — in every process that builds Payload (the app and the worker alike).
    setLogSink(createDatabaseLogSink(payload))

    // Once per boot, in every process that builds Payload: a deployment missing a variable fails
    // somewhere far from the cause (an e-mail that never leaves, a 500 on the first upload).
    const env = validateEnv()
    if (env.missing.length > 0 && process.env.NODE_ENV !== 'test') {
      logger[env.ok ? 'warn' : 'error']('Environment variables missing', {
        event: 'env.missing',
        required: env.missing.filter((v) => v.required).map((v) => v.key),
        optional: env.missing.filter((v) => !v.required).map((v) => v.key),
      })
    }
    const weak = weakProductionSecrets()
    if (weak.length > 0) {
      logger.error('Production secret shorter than 32 characters', { event: 'env.weak_secret', keys: weak })
    }

    // Every process that builds a Payload instance runs this — the Next app, `payload migrate`,
    // and now the worker (which needs Payload for the cleanup job). Only the app should seed:
    // migrations must not write rows mid-schema-change, and a second seeding process just races
    // the first. Payload sets PAYLOAD_MIGRATING itself during migrations; the worker sets it in
    // its own start script for the same reason.
    if (process.env.PAYLOAD_MIGRATING === 'true') {
      payload.logger.info('PAYLOAD_MIGRATING is set — skipping seed.')
      return
    }
    // Demo data is left to POST /api/seed in production — see RunSeedOptions. The cheap part
    // (categories, the SEED_SUPERADMIN_* bootstrap) still runs on every boot, as intended.
    await runSeed(payload, { includeDemoData: process.env.NODE_ENV !== 'production' })
  },
  admin: {
    user: Users.slug,
    importMap: {
      baseDir: path.resolve(dirname),
    },
    components: {
      // What the AI calls cost (usage-events) — platform admins only.
      afterNavLinks: ['@/components/admin/usage-dashboard-nav-link#UsageDashboardNavLink'],
      views: {
        usageDashboard: {
          Component: '@/components/admin/usage-dashboard-view#UsageDashboardView',
          path: '/usage-dashboard',
        },
      },
    },
  },
  // Every collection gets the same CRUD trail (create/update/delete at info, reads at debug),
  // applied here rather than collection by collection so a new collection is covered the moment
  // it joins this list instead of when somebody remembers to add the hook.
  collections: [
    Users,
    Media,
    Municipalities,
    EventCategories,
    Profiles,
    UserRoles,
    Events,
    Registrations,
    EventFeedback,
    AuthIdentities,
    Consents,
    AuditLog,
    Notifications,
    Favorites,
    OrganizerRequests,
    CoOrganizingRequests,
    EventDeletionRequests,
    Organizations,
    Exports,
    VolunteerInvitations,
    VolunteerRatings,
    ReviewComplaints,
    PoolInvitations,
    Microregions,
    EventSources,
    EventImportCandidates,
    ImportRuns,
    UsageEvents,
    SmsMessages,
    ResidentMessages,
    EmailUsage,
    PackageOrders,
    ActiveUserSnapshots,
    LegalRequirements,
    SystemLogs,
    SecurityEvents,
  ]
    .map(withCrudLogging)
    // Not logged CRUD by CRUD: a row per announcement, written and marked by the app itself — the
    // outbox's own log lines (outbox.*) say what matters.
    .concat(Outbox)
    // How much one REST read may return, whatever the URL asks for (lib/api/read-bounds).
    .map(withReadBounds),
  globals: [ImportSettings, BillingSettings, RetentionSettings, OperationalSwitches],
  hooks: {
    afterError: [
      ({ error, req, collection }) => {
        const user = req?.user as { id?: number | string; email?: string; role?: string } | undefined
        const correlationId = correlationIdFromHeaders(req?.headers)

        // The last net: anything Payload throws and nobody caught lands here instead of only in the
        // platform's own request log. Only a server error (5xx — a column that doesn't exist, a
        // dropped connection) is "the app is broken" and pages the platform team (lib/alerts/ops);
        // a 4xx is the request's fault (a wrong password, a refused access rule, a validation error).
        const status = (error as { status?: number }).status ?? 500

        // Not a failure: the password was right and an admin's login goes on to the second step
        // (lib/auth/admin-mfa) — the challenge in the data is for the client, and only for it.
        if (error instanceof MfaRequiredError) {
          logger.audit('Login awaits the second factor', { event: 'auth.mfa_challenge_issued', via: 'password', correlationId })
          return { response: { errors: [{ message: error.message, data: error.data ?? undefined }], correlationId } }
        }

        let pathname = ''
        try {
          pathname = new URL(req?.url ?? '', 'http://localhost').pathname
        } catch {
          // Local API call — no URL
        }
        const context = {
          ...serializeError(error),
          status,
          collection: collection?.slug ?? null,
          pathname: req?.url,
          method: req?.method,
          userId: user?.id,
          userEmail: user?.email,
          userRole: user?.role,
          correlationId,
        }
        if (status >= 500) {
          logger.fatal('Payload unhandled error', { event: 'payload.unhandled_error', ...context })
        } else if (collection?.slug === 'users' && pathname.endsWith('/login') && (status === 401 || status === 423)) {
          void logLoginFailure(req, status === 423)
        } else {
          logger.warn('Payload request error', { event: 'payload.request_error', ...context })
        }

        auditRefusal({ error, req, collection: collection?.slug })

        // Handing the id back means a user can quote the number from the screen and it maps
        // straight onto one line in System Logs.
        // A 5xx message is ours, not the caller's: a database error carries the SQL with its parameters
        // (e-mails, phone numbers). The full text is in the log line above, under this correlationId.
        const message = status >= 500 ? 'Něco se pokazilo. Zkuste to prosím znovu.' : error.message
        // The one error whose data the client needs: an admin's login handing over the challenge
        // for the second step (lib/auth/admin-mfa). Any other error's data stays on the server.
        return { response: { errors: [{ message }], correlationId } }
      },
    ],
  },
  // Nothing in the app speaks GraphQL (the frontend and the admin use REST and the Local API) — off,
  // rather than a second, unlimited query surface (no depth or complexity bound) over every collection.
  graphQL: { disable: true },
  // An admin's login answered with the second step (lib/auth/admin-mfa) isn't an error, and its data
  // carries the challenge — kept out of Payload's own error log; the afterError hook notes it.
  loggingLevels: { MfaRequiredError: false } as Config['loggingLevels'],
  editor: lexicalEditor(),
  secret: process.env.PAYLOAD_SECRET || '',
  // Frontend and backend are the same Next.js app now, so this is a safety net for
  // anyone hitting the API from a different origin, not the primary defense.
  cors: [process.env.NEXT_PUBLIC_APP_URL].filter(Boolean) as string[],
  csrf: [process.env.NEXT_PUBLIC_APP_URL].filter(Boolean) as string[],
  upload: {
    // Matches experimental.proxyClientMaxBodySize in next.config.ts. Photos are downscaled in the
    // browser first (src/lib/image.ts), so this is the cap on a client that skips that step, not
    // a size anybody legitimately reaches.
    limits: { fileSize: 25 * 1024 * 1024 },
  },
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  db: postgresAdapter({
    pool: {
      connectionString: databaseConnectionString(),
      // Every serverless instance holds its own pool, so the database sees max × instances
      // connections — keep it small there (and point DATABASE_URI at Neon's pooled "-pooler" host).
      // A request that can't get a connection fails after connectionTimeoutMillis instead of hanging
      // until the function times out (pg's default is to wait forever).
      max: Number(process.env.DATABASE_POOL_MAX) || (process.env.VERCEL ? 5 : 10),
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: process.env.VERCEL ? 10_000 : 30_000,
    },
    afterSchemaInit: [
      ({ schema, extendTable }) => {
        // The Registrations beforeValidate hook's "is this user already registered"
        // check is a find-then-create that isn't atomic — two near-simultaneous
        // requests (a double-click, a slow-network retry) can both pass the check
        // before either row commits, leaving two active registrations for the same
        // event+user and throwing off capacity counts. This index makes the DB itself
        // reject the second insert, closing the race the application-level check can't.
        extendTable({
          table: schema.tables.registrations,
          extraConfig: (table) => ({
            oneActiveRegistrationPerEventUser: uniqueIndex('registrations_active_event_user_idx')
              .on(table.event, table.user)
              .where(sql`${table.status} != 'cancelled'`),
          }),
        })
        // Compound indexes named here rather than through a collection's `indexes`, which names them
        // after the fields alone ("user_readAt_idx") — one namespace for every table in Postgres.
        extendTable({
          table: schema.tables.events,
          extraConfig: (table) => ({
            // The feed and the obec's overview: one obec's events by date.
            municipalityByDate: index('events_municipality_date_time_idx').on(table.municipality, table.dateTime),
            // The public listing (/api/events/upcoming) and the feeds: only what a visitor may see —
            // published, not cancelled, not deleted — so the index holds just those rows, by obec and
            // date. Its condition matches the listing's where clause; drift apart and it goes unused.
            visibleByMunicipalityAndDate: index('events_visible_municipality_date_idx')
              .on(table.municipality, table.dateTime)
              .where(sql`${table.deletedAt} IS NULL AND ${table.isDraft} IS NOT TRUE AND ${table.status} <> 'cancelled'`),
          }),
        })
        extendTable({
          table: schema.tables.registrations,
          extraConfig: (table) => ({
            // The capacity count at every sign-up and approval, and the public counts on every listing
            // (/api/events/registration-counts): one event's live registrations by status.
            liveByEventAndStatus: index('registrations_live_event_status_idx')
              .on(table.event, table.status)
              .where(sql`${table.deletedAt} IS NULL`),
          }),
        })
        // Append-only tables read by time (the retention job, the admin's lists, the dashboards): a BRIN
        // index is a few pages where a B-tree on created_at grows with every row — rows arrive in time
        // order, which is what BRIN needs.
        extendTable({
          table: schema.tables.system_logs,
          extraConfig: (table) => ({
            createdAtBrin: index('system_logs_created_at_brin_idx').using('brin', table.createdAt),
          }),
        })
        extendTable({
          table: schema.tables.security_events,
          extraConfig: (table) => ({
            createdAtBrin: index('security_events_created_at_brin_idx').using('brin', table.createdAt),
          }),
        })
        extendTable({
          table: schema.tables.event_import_candidates,
          extraConfig: (table) => ({
            // The same event found again on the next pass over its source — or by two imports running
            // at once — is the one candidate, whatever was decided about it (lib/import/pipeline).
            oneCandidatePerEvent: uniqueIndex('event_import_candidates_municipality_key_idx').on(
              table.municipality,
              table.externalKey,
            ),
          }),
        })
        extendTable({
          table: schema.tables.usage_events,
          extraConfig: (table) => ({
            // The usage dashboard and the import fair-use cap: one obec's (and user's) calls by date.
            municipalityByDate: index('usage_events_municipality_created_at_idx').on(table.municipality, table.createdAt),
            municipalityUserByDate: index('usage_events_municipality_user_created_at_idx').on(
              table.municipality,
              table.user,
              table.createdAt,
            ),
          }),
        })
        extendTable({
          table: schema.tables.notifications,
          extraConfig: (table) => ({
            // The unread badge — someone's notifications not read yet.
            unreadOfUser: index('notifications_user_read_at_idx').on(table.user, table.readAt),
          }),
        })
        // What the hooks check with a find-then-create (UserRoles, Organizations ensureOrganization /
        // ensureMunicipalityOrganization, Profiles ensureUniquePhone, lib/billing/active-users) — two
        // requests at once could both pass the check. The database turns the second one away.
        extendTable({
          table: schema.tables.user_roles,
          extraConfig: (table) => ({
            oneRolePerUserAndObec: uniqueIndex('user_roles_user_role_municipality_idx').on(
              table.user,
              table.role,
              table.municipality,
            ),
          }),
        })
        extendTable({
          table: schema.tables.organizations,
          extraConfig: (table) => ({
            // A soft-deleted one is revived, never made again — so the deleted count too.
            oneOrganizationPerOwnerAndObec: uniqueIndex('organizations_owner_municipality_idx')
              .on(table.owner, table.municipality)
              .where(sql`${table.owner} IS NOT NULL`),
            oneOwnOrganizationPerObec: uniqueIndex('organizations_obec_own_idx')
              .on(table.municipality)
              .where(sql`${table.type} = 'municipality'`),
          }),
        })
        extendTable({
          table: schema.tables.profiles,
          extraConfig: (table) => ({
            onePhonePerProfile: uniqueIndex('profiles_phone_idx')
              .on(table.phone)
              .where(sql`${table.phone} IS NOT NULL`),
          }),
        })
        extendTable({
          table: schema.tables.active_user_snapshots,
          extraConfig: (table) => ({
            // One per obec and month — a second would count twice in the licence band's average.
            onePerObecAndMonth: uniqueIndex('active_user_snapshots_municipality_month_idx').on(table.municipality, table.month),
          }),
        })
        return schema
      },
    ],
  }),
  email: resendAdapter({
    defaultFromAddress: process.env.RESEND_FROM_EMAIL || 'noreply@lonvita.cz',
    defaultFromName: process.env.RESEND_FROM_NAME || 'Lonvita',
    apiKey: process.env.RESEND_API_KEY || '',
  }),
  sharp,
  plugins: [
    s3Storage({
      collections: {
        media: (() => {
          const base = mediaPublicUrl()
          return base
            ? {
                prefix: 'media',
                // The files straight from the CDN (lib/s3/client mediaPublicUrl), not through Payload.
                disablePayloadAccessControl: true as const,
                generateFileURL: ({ filename, prefix }: { filename: string; prefix?: string }) =>
                  mediaFileUrl(base, filename, prefix),
              }
            : { prefix: 'media' }
        })(),
      },
      bucket: process.env.S3_BUCKET!,
      config: s3ClientConfig,
    }),
  ],
})

// Payload adds its document-lock collection while sanitizing, with "any signed-in user" access: anyone
// could lock any document and the admin would answer 423. Locks are the admin panel's business, and only
// the platform uses it. (Turning locking off instead would drop the table — a migration of its own.)
const platformOnly = ({ req }: { req: PayloadRequest }) => req.user?.role === 'admin'
export default config.then((sanitized) => {
  const locks = sanitized.collections.find((c) => c.slug === 'payload-locked-documents')
  if (locks)
    locks.access = { ...locks.access, create: platformOnly, read: platformOnly, update: platformOnly, delete: platformOnly }
  return sanitized
})
