import { JOB_VERSION } from '@/lib/queue/contracts'

import type { QueueJobEnvelope } from '@/lib/queue/contracts'

/** How long a job of a newer version waits before this worker looks at it again. */
export const NEWER_JOB_RETRY_MS = 60_000
/** Past this, a newer job still waiting means the new worker isn't coming — worth an error. */
export const NEWER_JOB_STUCK_MS = 30 * 60_000

/**
 * Whether this worker can run the job: one written by newer code (lib/queue/contracts JOB_VERSION)
 * goes back to the queue instead — the app deployed first and this worker's replacement is still
 * on its way (runtime/spawn-worker defers it). Jobs from before versioning carry no `v`: version 0.
 */
export const isNewerThanThisWorker = (data: Pick<QueueJobEnvelope, 'v'>, version = JOB_VERSION): boolean =>
  (data.v ?? 0) > version
