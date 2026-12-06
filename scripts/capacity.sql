-- Monthly capacity overview (system design, Phase 6): how the database grows, and how far each
-- Phase 7 trigger is. Read-only — run it once a month in the Neon SQL editor on the production branch
-- (or `psql "$OWNER_URL" -f scripts/capacity.sql`) and compare with last month's numbers.
--
-- Not in here, read beside it:
--   * compute (CU) use and the max CU it hit — Neon console → Monitoring. Trigger: CPU of the primary
--     above 60 % for days, even with the read replica (→ Neon Scale / higher max CU);
--   * how long the e-mail queue takes to drain after a send-out — the `ops.metrics` lines on the
--     dashboard (queues.email.waiting, oldestWaitingSeconds). Trigger: over 15 minutes (→ worker autoscaling);
--   * where the time goes — scripts/slow-queries.sql.

-- 1. The tables that grow: rows now, rows in the last 30 days, size, and months left to the
--    partitioning trigger (~50 M rows) at that pace. Counts of the last 30 days use created_at indexes.
WITH growth(table_name, last_30d) AS (
  SELECT 'system_logs', count(*) FROM system_logs WHERE created_at > now() - interval '30 days'
  UNION ALL SELECT 'security_events', count(*) FROM security_events WHERE created_at > now() - interval '30 days'
  UNION ALL SELECT 'audit_log', count(*) FROM audit_log WHERE created_at > now() - interval '30 days'
  UNION ALL SELECT 'usage_events', count(*) FROM usage_events WHERE created_at > now() - interval '30 days'
  UNION ALL SELECT 'sms_messages', count(*) FROM sms_messages WHERE created_at > now() - interval '30 days'
  UNION ALL SELECT 'notifications', count(*) FROM notifications WHERE created_at > now() - interval '30 days'
  UNION ALL SELECT 'outbox', count(*) FROM outbox WHERE created_at > now() - interval '30 days'
  UNION ALL SELECT 'registrations', count(*) FROM registrations WHERE created_at > now() - interval '30 days'
  UNION ALL SELECT 'events', count(*) FROM events WHERE created_at > now() - interval '30 days'
  UNION ALL SELECT 'users', count(*) FROM users WHERE created_at > now() - interval '30 days'
  UNION ALL SELECT 'event_feedback', count(*) FROM event_feedback WHERE created_at > now() - interval '30 days'
  UNION ALL SELECT 'import_runs', count(*) FROM import_runs WHERE created_at > now() - interval '30 days'
  UNION ALL SELECT 'event_import_candidates', count(*) FROM event_import_candidates WHERE created_at > now() - interval '30 days'
)
SELECT
  g.table_name,
  s.n_live_tup                                          AS rows_now,
  g.last_30d                                            AS rows_last_30d,
  pg_size_pretty(pg_total_relation_size(s.relid))       AS total_size,
  CASE WHEN g.last_30d > 0 THEN round(greatest(50000000 - s.n_live_tup, 0)::numeric / g.last_30d) END AS months_to_50m_rows,
  CASE WHEN s.n_live_tup > 50000000 THEN 'TRIGGER: partition it (Phase 7)' END AS trigger
FROM growth g
JOIN pg_stat_user_tables s ON s.relname = g.table_name
ORDER BY s.n_live_tup DESC;

-- 2. The whole database, and the ten biggest tables with their indexes.
SELECT pg_size_pretty(pg_database_size(current_database())) AS database_size;

SELECT
  relname                                               AS table_name,
  pg_size_pretty(pg_total_relation_size(relid))         AS total_size,
  pg_size_pretty(pg_indexes_size(relid))                AS index_size,
  n_live_tup                                            AS rows
FROM pg_stat_user_tables
ORDER BY pg_total_relation_size(relid) DESC
LIMIT 10;

-- 3. Bloat: dead rows the nightly deletes left behind, and whether autovacuum keeps up. Over 20 %
--    dead on a big table, or no autovacuum for weeks, is what a slow retention run looks like first.
SELECT
  relname                                               AS table_name,
  n_live_tup                                            AS live,
  n_dead_tup                                            AS dead,
  round(100 * n_dead_tup::numeric / nullif(n_live_tup + n_dead_tup, 0), 1) AS dead_pct,
  last_autovacuum
FROM pg_stat_user_tables
WHERE n_live_tup + n_dead_tup > 10000
ORDER BY n_dead_tup DESC
LIMIT 10;

-- 4. The nightly retention: how long the last runs took (data-retention.run in the audit log — written
--    on nights a rule removes). Trigger: over 5 minutes (→ partition the logs, retention by DROP PARTITION).
SELECT
  created_at,
  round((metadata->>'durationMs')::numeric / 1000, 1)  AS duration_s,
  metadata->'failed'                                    AS failed_steps,
  CASE WHEN (metadata->>'durationMs')::numeric > 300000 THEN 'TRIGGER: partition the logs (Phase 7)' END AS trigger
FROM audit_log
WHERE action = 'data-retention.run'
ORDER BY created_at DESC
LIMIT 10;

-- 5. Connections now, by state — the pool (5 per Vercel instance, workers on top) against the limit.
SELECT
  coalesce(state, 'background')                         AS state,
  count(*)                                              AS connections,
  current_setting('max_connections')::int               AS max_connections
FROM pg_stat_activity
WHERE datname = current_database()
GROUP BY 1
ORDER BY 2 DESC;

-- 6. The outbox: rows not yet handed to a queue, and the oldest one. Anything over 10 minutes old is
--    an SLO breach (see the artifact's Ověření) — the relay or Redis is down.
SELECT
  count(*)                                              AS undispatched,
  extract(epoch FROM now() - min(created_at))::int      AS oldest_seconds
FROM outbox
WHERE dispatched_at IS NULL;
