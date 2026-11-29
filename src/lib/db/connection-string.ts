/**
 * The database the app connects to. DATABASE_URI everywhere it is set (production, the worker, local);
 * DATABASE_URI_DATABASE_URL when it arrives from a Vercel storage connection with that prefix. A preview
 * deployment with the Neon integration gets its own database branch as DATABASE_URL — read only there,
 * and only when DATABASE_URI is left out of the Preview environment, so a preview never falls back to
 * production by accident of an extra variable.
 */
export const databaseConnectionString = (): string =>
  process.env.DATABASE_URI ||
  process.env.DATABASE_URI_DATABASE_URL ||
  (process.env.VERCEL_ENV === 'preview' ? process.env.DATABASE_URL : undefined) ||
  ''
