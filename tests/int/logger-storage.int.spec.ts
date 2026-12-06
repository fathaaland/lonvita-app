// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { StoredLogEntry } from '@/lib/logger'

/** A fresh logger with SYSTEM_LOG_DB_LEVEL as given (read once, when the module loads) and a sink
 * that only records what it is handed. */
const loggerWith = async (dbLevel?: string) => {
  vi.resetModules()
  if (dbLevel === undefined) delete process.env.SYSTEM_LOG_DB_LEVEL
  else process.env.SYSTEM_LOG_DB_LEVEL = dbLevel
  const loaded = await import('@/lib/logger')
  const stored: StoredLogEntry[] = []
  loaded.setLogSink(async (entry) => {
    stored.push(entry)
  })
  return { ...loaded, stored }
}

describe('What the logger writes into the database', () => {
  afterEach(() => {
    delete process.env.SYSTEM_LOG_DB_LEVEL
    vi.useRealTimers()
  })

  it('SYSTEM_LOG_DB_LEVEL=warn leaves info lines to the drain, keeps warnings, errors and sign-ins', async () => {
    const { logger, stored } = await loggerWith('warn')
    logger.info('E-mail sent', { event: 'email.send_succeeded' })
    logger.warn('Slow', { event: 'queue.slow' })
    logger.error('Broken', { event: 'job.failed' })
    logger.info('Signed in', { event: 'auth.login_succeeded' })
    expect(stored.map((e) => [e.kind, e.event])).toEqual([
      ['system', 'queue.slow'],
      ['system', 'job.failed'],
      ['security', 'auth.login_succeeded'],
    ])
  })

  it('off writes no system log at all, but still every security event', async () => {
    const { logger, stored } = await loggerWith('off')
    logger.error('Broken', { event: 'job.failed' })
    logger.audit('Password reset', { event: 'auth.password_reset' })
    expect(stored.map((e) => e.kind)).toEqual(['security'])
  })

  it('outside production the info lines are kept by default', async () => {
    const { logger, stored } = await loggerWith()
    logger.info('E-mail sent', { event: 'email.send_succeeded' })
    expect(stored).toHaveLength(1)
  })

  it('the same error again within a minute is counted, and the next stored copy says how many', async () => {
    vi.useFakeTimers()
    const { logger, stored, REPEAT_WINDOW_MS } = await loggerWith('warn')
    for (let i = 0; i < 5; i++) logger.error('Redis unreachable', { event: 'queue.unavailable' })
    logger.error('Something else', { event: 'queue.unavailable' })
    expect(stored).toHaveLength(2)

    vi.advanceTimersByTime(REPEAT_WINDOW_MS + 1)
    logger.error('Redis unreachable', { event: 'queue.unavailable' })
    expect(stored).toHaveLength(3)
    expect(stored[2].fields.repeated).toBe(4)
  })

  it('stops writing into a failing database for a while, then tries again', async () => {
    vi.useFakeTimers()
    vi.resetModules()
    process.env.SYSTEM_LOG_DB_LEVEL = 'warn'
    const loaded = await import('@/lib/logger')
    let calls = 0
    let failing = true
    loaded.setLogSink(async () => {
      calls++
      if (failing) throw new Error('connection refused')
    })
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    for (let i = 0; i < loaded.SINK_FAILURES_TO_PAUSE; i++) {
      loaded.logger.audit(`Sign-in ${i}`, { event: 'auth.login_succeeded' })
      await loaded.flushLogs()
    }
    expect(calls).toBe(loaded.SINK_FAILURES_TO_PAUSE)

    loaded.logger.audit('Sign-in while paused', { event: 'auth.login_succeeded' })
    await loaded.flushLogs()
    expect(calls).toBe(loaded.SINK_FAILURES_TO_PAUSE)

    failing = false
    vi.advanceTimersByTime(loaded.SINK_PAUSE_MS + 1)
    loaded.logger.audit('Sign-in after the pause', { event: 'auth.login_succeeded' })
    await loaded.flushLogs()
    expect(calls).toBe(loaded.SINK_FAILURES_TO_PAUSE + 1)
    errorSpy.mockRestore()
  })

  it('leaves system lines to the drain while too many writes are in flight, never security events', async () => {
    vi.resetModules()
    process.env.SYSTEM_LOG_DB_LEVEL = 'warn'
    const loaded = await import('@/lib/logger')
    const kinds: string[] = []
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    loaded.setLogSink(async (entry) => {
      kinds.push(entry.kind)
      await gate
    })
    for (let i = 0; i < loaded.MAX_PENDING_SYSTEM_WRITES + 5; i++) loaded.logger.error(`Broken ${i}`, { event: 'job.failed' })
    loaded.logger.audit('Signed in', { event: 'auth.login_succeeded' })
    expect(kinds.filter((k) => k === 'system')).toHaveLength(loaded.MAX_PENDING_SYSTEM_WRITES)
    expect(kinds.filter((k) => k === 'security')).toHaveLength(1)
    release()
    await loaded.flushLogs()
  })

  it('never thins sign-ins or audit entries, only a backend being unavailable', async () => {
    const { logger, stored } = await loggerWith('warn')
    for (let i = 0; i < 3; i++) logger.warn('Login failed', { event: 'auth.login_failed' })
    for (let i = 0; i < 3; i++) logger.audit('Role changed', { event: 'security.role_changed' })
    for (let i = 0; i < 3; i++) logger.warn('Rate limit down', { event: 'security.rate_limit_backend_unavailable' })
    expect(stored.filter((e) => e.event === 'auth.login_failed')).toHaveLength(3)
    expect(stored.filter((e) => e.event === 'security.role_changed')).toHaveLength(3)
    expect(stored.filter((e) => e.event === 'security.rate_limit_backend_unavailable')).toHaveLength(1)
  })
})
