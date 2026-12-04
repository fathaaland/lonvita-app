'use client'

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

import { queryKeys } from './keys'

/** 1 s, 2 s, 3 s … up to 5 s — most jobs finish within the first few looks. */
const stepMs = (attempt: number) => Math.min(1_000 * attempt, 5_000)

/**
 * Something the worker does for the user (an export, an import of a text or a file): its record is
 * read again while it runs — a little less often the longer it takes — and not at all once it's
 * finished or `timeoutMs` passed; then `onFinished` runs once, and everything on screen is refreshed
 * (whatever the job changed shows without F5). The status comes from the job's own record (Exports,
 * ImportRuns) — checked for access by its route and kept even if the queue loses the job.
 */
export function useJobStatus<T>({
  jobKey,
  fetchStatus,
  isFinished,
  onFinished,
  onTimeout,
  timeoutMs = 60_000,
}: {
  /** The job being watched — null: nothing is. */
  jobKey: string | null
  fetchStatus: (jobKey: string) => Promise<T | null>
  isFinished: (status: T) => boolean
  onFinished: (status: T) => void
  onTimeout?: () => void
  timeoutMs?: number
}) {
  const queryClient = useQueryClient()
  const startedAt = useRef(0)
  const handled = useRef<string | null>(null)

  useEffect(() => {
    if (jobKey) startedAt.current = Date.now()
  }, [jobKey])

  const query = useQuery({
    queryKey: queryKeys.jobs.status(jobKey ?? 'none'),
    enabled: !!jobKey,
    queryFn: () => fetchStatus(jobKey!),
    refetchOnWindowFocus: false,
    retry: 2,
    refetchInterval: (q) => {
      const status = q.state.data
      if (status && isFinished(status)) return false
      if (Date.now() - startedAt.current > timeoutMs) return false
      return stepMs(q.state.dataUpdateCount)
    },
  })

  useEffect(() => {
    if (!jobKey || handled.current === jobKey) return
    const status = query.data
    if (status && isFinished(status)) {
      handled.current = jobKey
      onFinished(status)
      void queryClient.invalidateQueries()
      return
    }
    if (startedAt.current && Date.now() - startedAt.current > timeoutMs && !query.isFetching) {
      handled.current = jobKey
      onTimeout?.()
    }
  }, [jobKey, query.data, query.isFetching, isFinished, onFinished, onTimeout, timeoutMs, queryClient])

  return { status: query.data ?? null, isWatching: !!jobKey && handled.current !== jobKey }
}
