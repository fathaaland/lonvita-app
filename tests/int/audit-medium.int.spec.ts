import { describe, expect, it } from 'vitest'

import { tookPart, type EventRow, type RegistrationRow } from '@/lib/analytics'
import { UNLIMITED_CAPACITY } from '@/lib/capacity'
import { withVerifiedTls } from '@/lib/db/connection-string'
import { hasLiveSession, SESSION_MAX_AGE_MS } from '@/lib/auth/sessions'

const event = (id: string, capacity: number): EventRow => ({
  id,
  title: id,
  date_time: '2026-11-01T10:00:00.000Z',
  capacity,
  status: 'published',
  category_ids: [],
  organizer_id: 'o',
  created_at: '2026-10-01T10:00:00.000Z',
})

const reg = (id: string, eventId: string, over: Partial<RegistrationRow> = {}): RegistrationRow => ({
  id,
  event_id: eventId,
  user_id: `u-${id}`,
  status: 'approved',
  created_at: '2026-10-02T10:00:00.000Z',
  attendance_status: 'not_marked',
  role: 'participant',
  ...over,
})

describe('tookPart — who counts as a participant in the obec report', () => {
  const events = new Map([
    ['limited', event('limited', 20)],
    ['open', event('open', UNLIMITED_CAPACITY)],
  ])

  it('counts marked attendance, and approved places at an event without a capacity limit', () => {
    const regs = [
      reg('a', 'limited', { attendance_status: 'attended' }),
      reg('b', 'limited'),
      reg('c', 'open'),
      reg('d', 'open', { status: 'rejected' }),
    ]
    expect(tookPart(regs, events).map((r) => r.id)).toEqual(['a', 'c'])
  })

  it('leaves volunteers out, the same as the approved registrations', () => {
    const regs = [reg('v', 'limited', { attendance_status: 'attended', role: 'volunteer' }), reg('w', 'open', { role: 'volunteer' })]
    expect(tookPart(regs, events)).toEqual([])
  })
})

describe('withVerifiedTls', () => {
  it('asks for verify-full instead of require / prefer / verify-ca', () => {
    expect(withVerifiedTls('postgres://u:p@h.neon.tech/db?sslmode=require')).toBe('postgres://u:p@h.neon.tech/db?sslmode=verify-full')
    expect(withVerifiedTls('postgres://u:p@h/db?sslmode=prefer&channel_binding=require')).toBe(
      'postgres://u:p@h/db?sslmode=verify-full&channel_binding=require',
    )
  })

  it('leaves a local database and an already strict one alone', () => {
    expect(withVerifiedTls('postgres://u:p@localhost:5432/db')).toBe('postgres://u:p@localhost:5432/db')
    expect(withVerifiedTls('postgres://u:p@h/db?sslmode=verify-full')).toBe('postgres://u:p@h/db?sslmode=verify-full')
  })
})

describe('hasLiveSession — absolute session age', () => {
  const now = Date.parse('2026-12-05T12:00:00.000Z')
  const user = (createdAt: string) => ({
    id: 1,
    sessions: [{ id: 's', createdAt, expiresAt: new Date(now + 60_000).toISOString() }],
  })

  it('keeps a session younger than the cap', () => {
    expect(hasLiveSession(user(new Date(now - SESSION_MAX_AGE_MS + 60_000).toISOString()), 's', now)).toBe(true)
  })

  it('ends one older than the cap, however often it was refreshed', () => {
    expect(hasLiveSession(user(new Date(now - SESSION_MAX_AGE_MS - 1).toISOString()), 's', now)).toBe(false)
  })
})
