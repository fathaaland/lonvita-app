import { NextResponse } from 'next/server'
import { z } from 'zod'
import { parseJsonBody } from '@/lib/api/body'
import { getPayload } from 'payload'

import config from '@payload-config'
import { writeAuditLog } from '@/collections/shared/auditLog'
import { logger } from '@/lib/logger'
import {
  EMAIL_QUEUE_NAME,
  HEAVY_QUEUE_NAME,
  QUEUE_NAME,
  SMS_QUEUE_NAME,
} from '@/lib/queue/contracts'
import { getEmailQueue, getHeavyQueue, getQueue, getSmsQueue } from '@/lib/queue/queues'
import { authUser } from '@/lib/auth/request-user'

/**
 * The jobs that used up their attempts stay in each queue's failed set for a while (removeOnFail) —
 * that set is the dead-letter queue. After an outage (the database, a provider) a superadmin sends
 * them all through again here, one queue at a time: a cancellation SMS hours late may be worse than
 * none, so the SMS queue is retried only when asked for by name.
 *
 * GET  /api/superadmin/queues → { queues: { [name]: { failed, waiting, delayed } } }
 * POST /api/superadmin/queues { queue } → { retried: <failed jobs sent again> }
 */
const QUEUES = {
  [QUEUE_NAME]: getQueue,
  [EMAIL_QUEUE_NAME]: getEmailQueue,
  [SMS_QUEUE_NAME]: getSmsQueue,
  [HEAVY_QUEUE_NAME]: getHeavyQueue,
} as const

async function superadmin(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  return user?.role === 'admin' ? { payload, user } : null
}

export async function GET(request: Request) {
  if (!(await superadmin(request)))
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const entries = await Promise.all(
    Object.entries(QUEUES).map(async ([name, get]) => {
      const counts = await get().getJobCounts('failed', 'waiting', 'delayed')
      return [name, counts] as const
    }),
  )
  return NextResponse.json(
    { queues: Object.fromEntries(entries) },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export async function POST(request: Request) {
  const admin = await superadmin(request)
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const parsed = await parseJsonBody(request, z.object({ queue: z.string().catch('') }).catch({ queue: '' }), { allowEmpty: true })
  const name = parsed.ok ? parsed.data.queue : ''
  if (!Object.hasOwn(QUEUES, name)) {
    return NextResponse.json(
      { error: `Neznámá fronta. Povolené: ${Object.keys(QUEUES).join(', ')}` },
      { status: 400 },
    )
  }
  const queue = QUEUES[name as keyof typeof QUEUES]()
  const failed = await queue.getFailedCount()
  await queue.retryJobs({ state: 'failed' })

  writeAuditLog(admin.payload, {
    action: 'superadmin.queue_retry_failed',
    actor: Number(admin.user.id),
    targetCollection: 'queues',
    targetId: name,
    metadata: { failed },
    source: request,
  })
  logger.audit('Failed queue jobs retried', {
    event: 'queue.failed_retried',
    queue: name,
    failed,
    userId: admin.user.id,
  })
  return NextResponse.json({ retried: failed })
}
