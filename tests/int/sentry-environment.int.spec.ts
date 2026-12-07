import { EventEmitter } from 'node:events'

import { describe, expect, it, vi } from 'vitest'

import { resolveSentryEnvironment } from '../../sentry.shared'
import { handleIdlePoolErrors } from '@/lib/db/pool-errors'

import type { Pool } from 'pg'

describe('Which Sentry environment an event lands in', () => {
  it('a Vercel function reports its Vercel environment', () => {
    expect(resolveSentryEnvironment({ VERCEL_ENV: 'production', VERCEL_REGION: 'fra1', NODE_ENV: 'production' })).toBe(
      'production',
    )
    expect(resolveSentryEnvironment({ VERCEL_ENV: 'preview', VERCEL_REGION: 'fra1', NODE_ENV: 'production' })).toBe(
      'preview',
    )
  })

  it('the browser bundle built on Vercel reports what the build inlined', () => {
    expect(resolveSentryEnvironment({ NEXT_PUBLIC_VERCEL_ENV: 'preview', NODE_ENV: 'production' })).toBe('preview')
  })

  it('a local production build with pulled Vercel variables is "local", never production', () => {
    expect(resolveSentryEnvironment({ VERCEL_ENV: 'production', NODE_ENV: 'production' })).toBe('local')
  })

  it('local development stays development', () => {
    expect(resolveSentryEnvironment({ NODE_ENV: 'development' })).toBe('development')
  })
})

describe('An idle database connection that dies', () => {
  it('is logged, not thrown as an uncaught exception', () => {
    const pool = new EventEmitter() as unknown as Pool
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    handleIdlePoolErrors(pool, 'primary')
    handleIdlePoolErrors(pool, 'primary')

    // Without a listener, emitting 'error' throws.
    expect(() => pool.emit('error', new Error('server conn crashed?'))).not.toThrow()
    expect(pool.listenerCount('error')).toBe(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('db.pool_idle_error'))
    warn.mockRestore()
  })
})
