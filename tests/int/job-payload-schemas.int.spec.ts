// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { EMAIL_QUEUE_NAME, HEAVY_QUEUE_NAME, JOB_NAMES, QUEUE_NAME, SMS_QUEUE_NAME } from '@/lib/queue/contracts'
import { isAllowedOnQueue, JOB_PAYLOAD_SCHEMAS, payloadProblem } from '@/lib/queue/payload-schemas'
import { WORKER_SCHEDULES } from '@/lib/queue/schedules'

describe('Job payloads a worker accepts (lib/queue/payload-schemas)', () => {
  it('every job type has a schema', () => {
    expect(Object.keys(JOB_PAYLOAD_SCHEMAS).sort()).toEqual(Object.values(JOB_NAMES).sort())
  })

  it('every schedule fires a job that passes, on the queue it is registered on', () => {
    for (const schedule of WORKER_SCHEDULES) {
      expect(payloadProblem({ jobType: schedule.jobType, payload: {} })).toBeNull()
      expect(isAllowedOnQueue(schedule.heavy ? HEAVY_QUEUE_NAME : QUEUE_NAME, schedule.jobType)).toBe(true)
    }
  })

  it('jobs as the app enqueues them pass', () => {
    expect(payloadProblem({ jobType: 'send-email', payload: { to: 'a@b.cz', subject: 'S', body: '<p>B</p>' } })).toBeNull()
    expect(payloadProblem({ jobType: 'send-sms', payload: { to: '+420777123456', message: 'Zrušeno', municipalityId: 3 } })).toBeNull()
    expect(
      payloadProblem({
        jobType: 'event-cancelled',
        payload: { eventId: 5, title: 'Akce', userIds: [1, '2'], registrationIds: [] },
      }),
    ).toBeNull()
    expect(payloadProblem({ jobType: 'import-events', payload: { kind: 'source', sourceId: 7 } })).toBeNull()
  })

  it('a field a newer deploy added does not make an older worker refuse the job', () => {
    expect(payloadProblem({ jobType: 'generate-export', payload: { exportId: 1, somethingNew: true } })).toBeNull()
  })

  it('a payload the processor cannot work with is named by its fields — never by their values', () => {
    const problem = payloadProblem({ jobType: 'send-email', payload: { to: 42, subject: 'secret subject', body: null } })
    expect(problem).toContain('to: invalid_union')
    expect(problem).toContain('body: invalid_type')
    expect(problem).not.toContain('secret subject')
    expect(payloadProblem({ jobType: 'event-cancelled', payload: { eventId: 5, title: 'A' } })).toContain('userIds')
    expect(payloadProblem({ jobType: 'import-events', payload: { kind: 'url' } })).toContain('kind')
  })

  it('an unknown job type is refused', () => {
    expect(payloadProblem({ jobType: 'drop-tables', payload: {} })).toMatch(/unknown job type/)
    expect(payloadProblem({ payload: {} })).toMatch(/unknown job type/)
  })

  it('the dedicated queues take only their own job types; the main queue keeps taking anything', () => {
    expect(isAllowedOnQueue(EMAIL_QUEUE_NAME, 'send-email-batch')).toBe(true)
    expect(isAllowedOnQueue(EMAIL_QUEUE_NAME, 'import-events')).toBe(false)
    expect(isAllowedOnQueue(SMS_QUEUE_NAME, 'send-email')).toBe(false)
    expect(isAllowedOnQueue(HEAVY_QUEUE_NAME, 'generate-export')).toBe(true)
    expect(isAllowedOnQueue(HEAVY_QUEUE_NAME, 'password-reset')).toBe(false)
    // Delayed jobs from before the dedicated queues existed (reminder-sms, send-email) still run there.
    expect(isAllowedOnQueue(QUEUE_NAME, 'reminder-sms')).toBe(true)
    expect(isAllowedOnQueue(QUEUE_NAME, 'send-email')).toBe(true)
  })
})
