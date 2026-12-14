type EnvVar = {
  key: string
  /** Other names the same value may arrive under (an integration's own variable). */
  aliases?: string[]
  description: string
  required: boolean
}

/** Mirrors .env.example — what the app reads, and whether it can run without it. */
const ENV_VARS: EnvVar[] = [
  {
    key: 'DATABASE_URI',
    // A preview's own Neon branch arrives as DATABASE_URL (lib/db/connection-string).
    aliases: ['DATABASE_URI_DATABASE_URL', ...(process.env.VERCEL_ENV === 'preview' ? ['DATABASE_URL'] : [])],
    description: 'PostgreSQL connection string',
    required: true,
  },
  {
    key: 'PAYLOAD_SECRET',
    description: 'Payload secret — signs every session token',
    required: true,
  },
  {
    key: 'NEXT_PUBLIC_APP_URL',
    description: 'Public app URL (e-mail links, CORS/CSRF, share previews)',
    required: true,
  },
  {
    key: 'REDIS_URL',
    description: 'Valkey/Redis — job queue, rate limiting, live capacity',
    required: true,
  },
  { key: 'S3_BUCKET', description: 'S3 bucket for photos and exports', required: true },
  { key: 'S3_REGION', description: 'S3 region', required: true },
  { key: 'S3_ACCESS_KEY_ID', description: 'S3 access key ID', required: true },
  { key: 'S3_SECRET_ACCESS_KEY', description: 'S3 secret access key', required: true },
  {
    key: 'S3_ENDPOINT',
    description: 'S3-compatible endpoint (Cloudflare R2, MinIO) — unset means AWS S3 itself',
    required: false,
  },
  {
    key: 'MEDIA_PUBLIC_URL',
    description: 'Public CDN address of the media bucket (https) — photos then skip /api/media/file',
    required: false,
  },
  { key: 'RESEND_API_KEY', description: 'Resend — every e-mail the app sends', required: true },
  {
    key: 'RESEND_FROM_EMAIL',
    description: 'Sender address of every e-mail — the worker refuses to send without it',
    required: true,
  },
  { key: 'RESEND_FROM_NAME', description: 'Sender name shown with the address', required: false },
  {
    key: 'RESEND_WEBHOOK_SECRET',
    description: 'Resend — signing secret of the webhook that reports undeliverable addresses (/api/webhooks/resend)',
    required: false,
  },
  {
    key: 'BULKGATE_APPLICATION_ID',
    description: 'BulkGate — SMS (cancellations, changes, reminders); none go out without it',
    required: false,
  },
  {
    key: 'BULKGATE_APPLICATION_TOKEN',
    description: 'BulkGate — SMS (cancellations, changes, reminders); none go out without it',
    required: false,
  },
  {
    // The app reads the public DSN; SENTRY_DSN is the worker's name for the same value.
    key: 'NEXT_PUBLIC_SENTRY_DSN',
    aliases: ['SENTRY_DSN'],
    description: 'Sentry — errors of the server and the browser',
    required: false,
  },
  {
    key: 'TURNSTILE_SECRET_KEY',
    description: 'Cloudflare Turnstile — captcha on sign-in, registration and password reset (off without it)',
    required: false,
  },
  {
    key: 'NEXT_PUBLIC_TURNSTILE_SITE_KEY',
    description: "Cloudflare Turnstile — the widget's site key, together with TURNSTILE_SECRET_KEY",
    required: false,
  },
  {
    key: 'OPS_DISCORD_WEBHOOK_URL',
    description: 'Discord webhook of the platform team — crashes, attacks, data-loss risks (lib/alerts/ops)',
    required: false,
  },
  { key: 'OPS_ALERT_EMAILS', description: 'E-mail addresses of the platform team for the same alerts', required: false },
  { key: 'SEED_SECRET', description: 'Bearer secret of POST /api/seed', required: false },
  {
    key: 'GOOGLE_CLIENT_ID',
    description: 'Google sign-in (button hidden without it)',
    required: false,
  },
  {
    key: 'GOOGLE_CLIENT_SECRET',
    description: 'Google sign-in (button hidden without it)',
    required: false,
  },
  {
    key: 'AUDIT_EXPORT_BUCKET',
    description:
      'S3 bucket with Object Lock for the nightly write-once copy of the audit log and security events (not copied without it)',
    required: false,
  },
  {
    key: 'ANTHROPIC_API_KEY',
    description:
      'Claude API — the worker reads events out of web pages, PDFs and pasted text (iCal and schema.org sources work without it)',
    required: false,
  },
  {
    key: 'DATABASE_URI_READ',
    description: "Read replica for overviews (usage dashboard, an obec's package usage) — unset, they read the main database",
    required: false,
  },
  {
    key: 'DATA_RETENTION_MODE',
    description: 'Worker data retention — "enforce" deletes what is due; unset, it only reports (dry run)',
    required: false,
  },
  {
    key: 'DATA_RETENTION_ENFORCE_STEPS',
    description:
      'Worker data retention — retention steps that delete even during a dry run, comma-separated (e.g. old-system-logs)',
    required: false,
  },
  {
    key: 'SYSTEM_LOG_DB_LEVEL',
    description:
      'Lowest level of system log written to the database (info|warn|error|off); default warn in production — the rest only goes to the log drain',
    required: false,
  },
]

export type EnvValidationResult = {
  missing: EnvVar[]
  ok: boolean
}

const isSet = ({ key, aliases = [] }: EnvVar) => [key, ...aliases].some((name) => process.env[name]?.trim())

/** Which variables are missing — reported, not thrown: a half-configured preview should still
 * boot far enough to show what it lacks. */
export const validateEnv = (): EnvValidationResult => {
  const missing = ENV_VARS.filter((envVar) => !isSet(envVar))
  return { missing, ok: missing.every((envVar) => !envVar.required) }
}

/** At least 32 characters — the key behind every session token and, through HKDF, behind the
 * encrypted TOTP secrets (lib/auth/totp). */
export const MIN_PAYLOAD_SECRET_LENGTH = 32

/** A deployed production — Vercel's runtime (VERCEL_REGION is set only there, not by `vercel env pull`)
 * or the worker's Railway environment. Not a production build on a laptop or in docker-compose. */
export const isDeployedProduction = (env: Record<string, string | undefined> = process.env): boolean =>
  (Boolean(env.VERCEL_REGION) && env.VERCEL_ENV === 'production') || env.RAILWAY_ENVIRONMENT_NAME === 'production'

/**
 * Secrets too weak for production. Payload itself refuses to start without PAYLOAD_SECRET; a short one
 * it accepts. Reported, not thrown: replacing the secret signs everybody out and makes every admin's
 * TOTP secret undecryptable (they re-enrol), so it is a planned change, not something a deploy forces.
 */
export const weakProductionSecrets = (env: Record<string, string | undefined> = process.env): string[] =>
  isDeployedProduction(env) && (env.PAYLOAD_SECRET?.length ?? 0) < MIN_PAYLOAD_SECRET_LENGTH ? ['PAYLOAD_SECRET'] : []
