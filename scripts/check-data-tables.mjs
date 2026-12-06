// Fails when a table of the schema has no decision in scripts/data-tables.json — how its rows belong
// to an obec, and what keeps it from growing for ever.
//
// Why: municipality_id on every table with an obec's data is what keeps the obce apart (access rules,
// the contract-end erasure, tests/int/tenant-isolation) and what would let the data be split one day.
// A table nobody cleans grows until it's the slowest thing in the database. Both are easy to forget
// when adding a collection, and expensive to find out later.
//
// Reads the newest migration snapshot (src/migrations/*.json) — the schema production will have.
// Payload's own tables (payload_*) and child tables (arrays, *_rels: rows of their parent) are skipped.
//
// Usage: node scripts/check-data-tables.mjs
import { existsSync, readFileSync, readdirSync } from 'node:fs'

const MIGRATIONS = 'src/migrations'
const RETENTION = 'worker/src/processors/data-retention.processor.ts'
const PROCESSORS = 'worker/src/processors'

const snapshotFile = readdirSync(MIGRATIONS)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .at(-1)
const snapshot = JSON.parse(readFileSync(`${MIGRATIONS}/${snapshotFile}`, 'utf8'))
const { tables: registry } = JSON.parse(readFileSync('scripts/data-tables.json', 'utf8'))
const retentionSource = readFileSync(RETENTION, 'utf8')

const tables = new Map(Object.values(snapshot.tables).map((table) => [table.name, table]))
const isChild = (table) =>
  table.name.endsWith('_rels') || '_parent_id' in table.columns || 'parent_id' in table.columns
const checked = [...tables.values()].filter((table) => !table.name.startsWith('payload_') && !isChild(table))

const errors = []
for (const table of checked) {
  const entry = registry[table.name]
  if (!entry) {
    errors.push(`${table.name}: not in scripts/data-tables.json — say how it belongs to an obec and what keeps it from growing`)
    continue
  }
  const hasColumn = 'municipality_id' in table.columns
  const { obec, growth } = entry

  if (obec === 'municipality_id' && !hasColumn) errors.push(`${table.name}: obec says municipality_id, the table has no such column`)
  else if (hasColumn && obec !== 'municipality_id') errors.push(`${table.name}: has municipality_id — obec must say so, not "${obec}"`)
  else if (obec?.startsWith('via:')) {
    const parent = obec.slice(4)
    const pointsAt = Object.values(table.foreignKeys ?? {}).some((fk) => fk.tableTo === parent)
    if (!tables.has(parent)) errors.push(`${table.name}: obec via "${parent}", no such table`)
    else if (!pointsAt) errors.push(`${table.name}: obec via "${parent}", but no foreign key points there`)
  } else if (!['municipality_id', 'person', 'platform', 'global', 'tenant', 'referenced'].includes(obec)) {
    errors.push(`${table.name}: unknown obec "${obec}"`)
  }

  if (typeof growth !== 'string' || growth.trim() === '') errors.push(`${table.name}: growth is empty`)
  else if (growth.startsWith('retention:')) {
    const step = growth.slice('retention:'.length)
    if (!retentionSource.includes(`name: '${step}'`)) errors.push(`${table.name}: no retention step "${step}" in ${RETENTION}`)
  } else if (growth.startsWith('job:')) {
    const job = growth.slice('job:'.length)
    if (!existsSync(`${PROCESSORS}/${job}.processor.ts`)) errors.push(`${table.name}: no worker processor ${PROCESSORS}/${job}.processor.ts`)
  } else if (!/^(bounded|kept): \S/.test(growth) && growth !== 'global') {
    errors.push(`${table.name}: growth must be retention:<step>, job:<processor>, "bounded: why", "kept: why" or global`)
  }
}
for (const name of Object.keys(registry)) {
  if (!checked.some((table) => table.name === name)) errors.push(`${name}: in scripts/data-tables.json but not in the schema any more`)
}

if (errors.length === 0) {
  console.log(`check-data-tables: ${checked.length} tables (${snapshotFile}), each with its obec key and growth rule`)
  process.exit(0)
}
console.error(`::error::check-data-tables: ${errors.length} table(s) without a decision (${snapshotFile})`)
for (const error of errors) console.error(`  ${error}`)
process.exit(1)
