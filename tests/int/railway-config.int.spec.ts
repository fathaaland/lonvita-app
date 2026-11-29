import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

// `railway config apply` deletes a variable .railway/railway.ts doesn't list, and the heavy worker gets
// only what is shared with it — a setting added to the code and forgotten there works on Vercel and
// silently not in the worker. Read from the source: the file needs Railway's runner to be evaluated.

const source = readFileSync(path.join(process.cwd(), '.railway/railway.ts'), 'utf8')
const shared = source.slice(source.indexOf('const SHARED_ENV'), source.indexOf('] as const'))
const mainEnv = source.slice(source.indexOf("service('lonvita-app'"), source.indexOf("service('lonvita-worker-heavy'"))

/** Settings of the code both workers run, that someone may set on Railway. */
const WORKER_SETTINGS = [
  'DATA_RETENTION_ENFORCE_STEPS',
  'DATA_RETENTION_MODE',
  'EMAIL_BACKLOG_ALERT',
  'EMAIL_RATE_PER_SECOND',
  'IMPORT_AI_MODEL',
  'LOG_LEVEL',
  'NOMINATIM_API_KEY',
  'NOMINATIM_BASE_URL',
  'NOMINATIM_RATE_PER_SECOND',
  'SMS_RATE_PER_SECOND',
  'SYSTEM_LOG_DB_LEVEL',
]

/** What an import (the heavy queue) reads. */
const HEAVY_NEEDS = ['ANTHROPIC_API_KEY', 'IMPORT_AI_MODEL', 'NOMINATIM_API_KEY', 'NOMINATIM_BASE_URL', 'NOMINATIM_RATE_PER_SECOND']

describe('Railway configuration of the workers', () => {
  it.each(WORKER_SETTINGS)('%s survives a config apply', (name) => {
    expect(mainEnv).toMatch(new RegExp(`^\\s+${name}: preserve\\(\\),$`, 'm'))
  })

  it.each(HEAVY_NEEDS)('%s reaches the heavy worker', (name) => {
    expect(shared).toContain(`'${name}'`)
  })

  it('everything shared with the heavy worker is set on the main one', () => {
    const names = [...shared.matchAll(/^\s+'([A-Z0-9_]+)',$/gm)].map((m) => m[1])
    expect(names.length).toBeGreaterThan(10)
    for (const name of names) expect(mainEnv).toContain(`${name}: preserve()`)
  })
})
