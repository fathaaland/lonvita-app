import { afterEach, describe, expect, it } from 'vitest'

import { databaseConnectionString } from '@/lib/db/connection-string'

const NAMES = ['DATABASE_URI', 'DATABASE_URI_DATABASE_URL', 'DATABASE_URL', 'VERCEL_ENV'] as const
const saved = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]))

const withEnv = (env: Partial<Record<(typeof NAMES)[number], string>>) => {
  for (const name of NAMES) delete process.env[name]
  Object.assign(process.env, env)
  return databaseConnectionString()
}

describe('Which database the app connects to', () => {
  afterEach(() => {
    for (const name of NAMES) {
      if (saved[name] === undefined) delete process.env[name]
      else process.env[name] = saved[name]
    }
  })

  it('DATABASE_URI wins wherever it is set — a preview that still has it reads that, not its branch', () => {
    expect(withEnv({ DATABASE_URI: 'postgres://main', DATABASE_URL: 'postgres://branch', VERCEL_ENV: 'preview' })).toBe(
      'postgres://main',
    )
  })

  it("a preview without it reads the Neon integration's branch", () => {
    expect(withEnv({ DATABASE_URL: 'postgres://branch', VERCEL_ENV: 'preview' })).toBe('postgres://branch')
  })

  it('production never falls back to DATABASE_URL', () => {
    expect(withEnv({ DATABASE_URL: 'postgres://other', VERCEL_ENV: 'production' })).toBe('')
  })

  it('a Vercel storage connection with the DATABASE_URI prefix still works', () => {
    expect(withEnv({ DATABASE_URI_DATABASE_URL: 'postgres://prefixed' })).toBe('postgres://prefixed')
  })
})
