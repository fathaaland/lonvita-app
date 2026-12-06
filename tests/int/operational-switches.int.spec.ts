// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  OPERATIONAL_SWITCHES_TTL_MS,
  readOperationalSwitches,
  resetOperationalSwitchesCache,
} from '@/lib/operational-switches'
import { mediaFileUrl, mediaPublicUrl } from '@/lib/s3/client'

import type { Payload } from 'payload'

const payloadReturning = (findGlobal: () => Promise<unknown>) => ({ findGlobal: vi.fn(findGlobal) }) as unknown as Payload & {
  findGlobal: ReturnType<typeof vi.fn>
}

describe('Operational switches', () => {
  afterEach(() => resetOperationalSwitchesCache())

  it('reads the global and keeps it for the TTL, then reads again', async () => {
    const payload = payloadReturning(async () => ({ smsPaused: true, importsPaused: null }))
    expect(await readOperationalSwitches(payload, 1_000)).toEqual({
      smsPaused: true,
      importsPaused: false,
      tipsDigestPaused: false,
      registrationsPausedEventIds: [],
    })
    await readOperationalSwitches(payload, 1_000 + OPERATIONAL_SWITCHES_TTL_MS - 1)
    expect(payload.findGlobal).toHaveBeenCalledTimes(1)
    await readOperationalSwitches(payload, 1_000 + OPERATIONAL_SWITCHES_TTL_MS)
    expect(payload.findGlobal).toHaveBeenCalledTimes(2)
  })

  it('pauses nothing when the global cannot be read', async () => {
    const payload = payloadReturning(async () => {
      throw new Error('connection refused')
    })
    expect(await readOperationalSwitches(payload)).toEqual({
      smsPaused: false,
      importsPaused: false,
      tipsDigestPaused: false,
      registrationsPausedEventIds: [],
    })
  })

  it('reads the paused events as ids, populated or not', async () => {
    const payload = payloadReturning(async () => ({ registrationsPausedEvents: [7, { id: 9 }, null] }))
    expect((await readOperationalSwitches(payload)).registrationsPausedEventIds).toEqual([7, 9])
  })
})

describe('Media from the CDN (MEDIA_PUBLIC_URL)', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('off unless set', () => {
    vi.stubEnv('MEDIA_PUBLIC_URL', '')
    expect(mediaPublicUrl()).toBeNull()
  })

  it('https only in production, trailing slash dropped', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('MEDIA_PUBLIC_URL', 'https://media.lonvita.cz/')
    expect(mediaPublicUrl()).toBe('https://media.lonvita.cz')
    vi.stubEnv('MEDIA_PUBLIC_URL', 'http://media.lonvita.cz')
    expect(mediaPublicUrl()).toBeNull()
  })

  it('a file URL is the object key under the base, each part escaped', () => {
    expect(mediaFileUrl('https://media.lonvita.cz', 'pouť 2026.jpg', 'media')).toBe(
      'https://media.lonvita.cz/media/pou%C5%A5%202026.jpg',
    )
    expect(mediaFileUrl('https://media.lonvita.cz', 'a.png')).toBe('https://media.lonvita.cz/a.png')
  })
})

describe('The read replica setting (DATABASE_URI_READ)', () => {
  it('only a Postgres URL counts; anything else means the main database', async () => {
    const { replicaUrl } = await import('@/lib/db/report-db')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(replicaUrl('postgresql://u:p@ep-x-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require')).toContain('ep-x-pooler')
    expect(replicaUrl('')).toBeNull()
    expect(replicaUrl(undefined)).toBeNull()
    expect(replicaUrl('...')).toBeNull()
    expect(replicaUrl('https://example.com')).toBeNull()
    warn.mockRestore()
  })
})
