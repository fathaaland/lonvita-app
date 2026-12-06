-- Time limits for the app's database role (lonvita_app: the web app on Vercel and the worker on Railway).
--
-- Why: without them one stuck query, or a transaction holding the row lock of a popular event during a
-- rush of sign-ups (Registrations: SELECT … FOR UPDATE), keeps its connection for as long as it likes.
-- Every request behind it waits on the same lock, the pool of 5 connections per Vercel instance runs dry
-- and the functions time out one after another. With them the one bad statement fails, its lock goes,
-- and the rest carry on.
--
--   statement_timeout                    30 s  — the slowest legitimate statement (a year of the usage
--                                                ledger, an export's load) is far below; a runaway is not
--   lock_timeout                         10 s  — a sign-up waits its turn on the event row, not forever
--   idle_in_transaction_session_timeout  60 s  — a transaction left open (a crashed request) gives its
--                                                locks back
--
-- Role defaults apply to every new server connection of the role, the pooled ("-pooler") ones included.
-- Connections already open keep the old values until they are replaced — the pooler recycles them on
-- its own; restarting the Neon compute applies them at once.
--
-- Not for lonvita_backup (pg_dump of the whole database runs for minutes) nor for the owner
-- (migrations: an index build on a large table may take longer).
--
-- Run as the owner:
--   psql "$OWNER_DIRECT_URL" -v ON_ERROR_STOP=1 -f scripts/neon-timeouts.sql
-- Undo: ALTER ROLE lonvita_app RESET statement_timeout; (and the same for the other two)

\set ON_ERROR_STOP on

ALTER ROLE lonvita_app SET statement_timeout = '30s';
ALTER ROLE lonvita_app SET lock_timeout = '10s';
ALTER ROLE lonvita_app SET idle_in_transaction_session_timeout = '60s';

-- Check: the three settings, as a new connection of the role will get them.
SELECT r.rolname, s.setconfig
FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole
WHERE r.rolname = 'lonvita_app';
