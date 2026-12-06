-- Weekly review of what the database spends its time on (system design, Phase 2: observability).
--
-- Once, as the owner (neondb_owner) on the production branch — Neon preloads the library, the
-- extension only has to exist in the database:
--
--   CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
--
-- Then once a week, in the Neon SQL editor (or `psql "$OWNER_URL" -f scripts/slow-queries.sql`):
-- the queries with the most total time first. A new name near the top after a deploy is the one to
-- look at (EXPLAIN it, an index via extendTable in payload.config.ts). After a fix, reset the
-- counters so next week's list shows the new state:
--
--   SELECT pg_stat_statements_reset();
--
-- Counters also start over when the compute restarts (Neon restarts it for upgrades).

-- 1. Where the time goes.
SELECT
  round(total_exec_time::numeric / 1000, 1)        AS total_s,
  calls,
  round(mean_exec_time::numeric, 1)                AS mean_ms,
  round(max_exec_time::numeric, 1)                 AS max_ms,
  rows,
  round(100 * shared_blks_hit::numeric / nullif(shared_blks_hit + shared_blks_read, 0), 1) AS cache_hit_pct,
  left(regexp_replace(query, '\s+', ' ', 'g'), 160) AS query
FROM pg_stat_statements
WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
ORDER BY total_exec_time DESC
LIMIT 20;

-- 2. Slow one by one (a sign-up waits on these), at least 20 calls so a one-off migration is left out.
SELECT
  round(mean_exec_time::numeric, 1)                AS mean_ms,
  calls,
  left(regexp_replace(query, '\s+', ' ', 'g'), 160) AS query
FROM pg_stat_statements
WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
  AND calls >= 20
ORDER BY mean_exec_time DESC
LIMIT 10;

-- 3. Tables read by sequential scans more than by index (a missing index shows here first).
SELECT relname, seq_scan, idx_scan, n_live_tup
FROM pg_stat_user_tables
WHERE seq_scan > coalesce(idx_scan, 0) AND n_live_tup > 1000
ORDER BY seq_scan DESC
LIMIT 10;
