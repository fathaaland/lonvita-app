// Fails when a migration added in this branch doesn't start its up() with
//   await db.execute(sql`SET LOCAL lock_timeout = '5s'`)
//
// Why: migrations run on the production database while the app serves traffic. An ALTER TABLE takes
// an exclusive lock; when a long transaction holds the table, the ALTER waits — and every query of the
// app on that table queues up behind the waiting ALTER. With a lock_timeout the migration gives up
// after a few seconds instead, the deploy fails, and the previous release stays live (vercel-build.sh).
// Retrying the deploy a minute later is the whole recovery. SET LOCAL: Payload runs each migration in
// its own transaction, so the setting ends with it.
//
// Only added migrations are checked — the ones already applied can't change. A migration that must
// wait longer (a big backfill) sets its own value; any `lock_timeout` in up() passes.
//
// Usage: node scripts/check-migration-lock-timeout.mjs <base-branch>   |   --files a.ts b.ts
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)
let files
if (args[0] === '--files') {
  files = args.slice(1)
} else if (args[0]) {
  const out = execFileSync(
    'git',
    ['diff', '--name-only', '--diff-filter=A', `origin/${args[0]}`, 'HEAD', '--', 'src/migrations'],
    { encoding: 'utf8' },
  )
  files = out.split('\n').filter(Boolean)
} else {
  console.error('usage: check-migration-lock-timeout.mjs <base-branch> | --files <file...>')
  process.exit(2)
}
files = files.filter((file) => file.endsWith('.ts') && !file.endsWith('index.ts'))

const missing = []
for (const file of files) {
  const source = readFileSync(file, 'utf8')
  const upStart = source.search(/export\s+async\s+function\s+up\b/)
  if (upStart === -1) continue
  const downStart = source.search(/export\s+async\s+function\s+down\b/)
  const up = source.slice(upStart, downStart > upStart ? downStart : undefined)
  if (!/SET\s+LOCAL\s+lock_timeout/i.test(up)) missing.push(file)
}

if (missing.length === 0) {
  console.log(`check-migration-lock-timeout: ${files.length} new migration(s), all set a lock_timeout`)
  process.exit(0)
}
console.error("::error::A new migration has no lock_timeout. Start its up() with: await db.execute(sql`SET LOCAL lock_timeout = '5s'`)")
for (const file of missing) console.error(`  ${file}`)
process.exit(1)
