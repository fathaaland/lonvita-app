#!/bin/sh
# Vercel build (vercel.json buildCommand). Migrations run only for the production deployment — or for
# a preview whose database is its own (a Neon branch per preview), marked with MIGRATE_ON_BUILD=true
# in that environment. Otherwise every pull request's preview would migrate whatever DATABASE_URI it
# was given — by default the production database — with code that never reached main.
#
# Production, in this order, each step only once the one before it went through:
#   1. CI passed on this very commit (scripts/wait-for-ci.mjs) — Vercel starts building a push to main
#      at once, alongside CI;
#   2. the app builds — a build that fails leaves the database as it was;
#   3. the migrations — a migration that fails fails the deployment, the previous release stays live.
set -eu

# A preview with the Neon integration gets its own database branch as DATABASE_URL (pooled) and
# DATABASE_URL_UNPOOLED (direct) — used when DATABASE_URI is left out of the Preview environment, the
# same way the deployed app picks it up (src/lib/db/connection-string.ts).
if [ "${VERCEL_ENV:-}" = "preview" ] && [ -z "${DATABASE_URI:-}" ] && [ -n "${DATABASE_URL:-}" ]; then
  export DATABASE_URI="$DATABASE_URL"
  if [ -z "${DATABASE_URI_MIGRATE:-}" ] && [ -n "${DATABASE_URL_UNPOOLED:-}" ]; then
    export DATABASE_URI_MIGRATE="$DATABASE_URL_UNPOOLED"
  fi
  echo "vercel-build: preview uses the database branch from the Neon integration"
fi

# A preview migrates only its own branch: MIGRATE_ON_BUILD=true with DATABASE_URI (or
# DATABASE_URI_MIGRATE) still set in the Preview environment would run unreleased migrations against
# whatever that is — production, unless someone changed it.
if [ "${VERCEL_ENV:-}" = "preview" ] && [ "${MIGRATE_ON_BUILD:-}" = "true" ]; then
  migrate_target="${DATABASE_URI_MIGRATE:-${DATABASE_URI:-}}"
  if [ -z "${DATABASE_URL:-}" ] || { [ "$migrate_target" != "$DATABASE_URL" ] && [ "$migrate_target" != "${DATABASE_URL_UNPOOLED:-}" ]; }; then
    echo "vercel-build: refusing to migrate a preview — its database is not the branch the Neon integration made." >&2
    echo "vercel-build: remove DATABASE_URI and DATABASE_URI_MIGRATE from the Preview environment, or unset MIGRATE_ON_BUILD." >&2
    exit 1
  fi
fi

if [ "${VERCEL_ENV:-}" = "production" ] || [ "${MIGRATE_ON_BUILD:-}" = "true" ]; then
  if [ "${VERCEL_ENV:-}" = "production" ]; then
    node scripts/wait-for-ci.mjs
  fi

  # Pages prerendered by the build (the sitemap) read the database as it still is. The seed that every
  # Payload boot runs is left to the deployed app — at build time it would write with the new code
  # into the old schema.
  PAYLOAD_MIGRATING=true pnpm run build

  # The point to restore to if a migration turns out wrong: Neon keeps point-in-time history (7 days),
  # so this timestamp is the restore point — no snapshot needed. In the deploy's build log.
  echo "vercel-build: restore point before migrations: $(date -u +%Y-%m-%dT%H:%M:%SZ) (Neon point-in-time restore)"
  echo "vercel-build: running migrations (VERCEL_ENV=${VERCEL_ENV:-unset})"
  # Migrations change the schema, which the app's own role (lonvita_app, scripts/neon-roles.sql) may not
  # — they run as the owner, through a direct (not -pooler) connection string when one is given.
  # Prints the shape and warns about a missing pooler or TLS; DB_URL_STRICT=1 turns the warnings into a
  # failed build (before any migration ran). A crash of the script itself never blocks the deploy.
  node scripts/db-url-shape.mjs || [ "${DB_URL_STRICT:-}" != "1" ]
  DATABASE_URI="${DATABASE_URI_MIGRATE:-${DATABASE_URI:-}}" pnpm payload migrate
else
  echo "vercel-build: skipping migrations (VERCEL_ENV=${VERCEL_ENV:-unset}, MIGRATE_ON_BUILD not set)"
  pnpm run build
fi
