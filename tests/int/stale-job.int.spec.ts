// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { isFromBeforeRecord } from '../../worker/src/runtime/stale-job'

const created = '2026-12-08T10:00:00.000Z'
const at = (iso: string) => new Date(iso).getTime()

describe('A delayed job from before its record existed (worker runtime/stale-job)', () => {
  it('a job queued after the record is its own', () => {
    expect(isFromBeforeRecord({ createdAt: created }, at('2026-12-08T10:00:05.000Z'))).toBe(false)
  })

  it('a job queued days before the record is from a reset database — skipped', () => {
    expect(isFromBeforeRecord({ createdAt: created }, at('2026-12-01T09:00:00.000Z'))).toBe(true)
  })

  it('clocks a few seconds apart are not mistaken for it', () => {
    expect(isFromBeforeRecord({ createdAt: created }, at('2026-12-08T09:59:30.000Z'))).toBe(false)
  })

  it('a job without a timestamp, or a record without createdAt, is never skipped for it', () => {
    expect(isFromBeforeRecord({ createdAt: created }, undefined)).toBe(false)
    expect(isFromBeforeRecord({ createdAt: null }, at('2026-12-01T09:00:00.000Z'))).toBe(false)
  })
})
