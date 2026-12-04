'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'

import { onApiChange } from '@/integrations/payload/client'

import { queryKeys } from './keys'

/**
 * The browser's one cache of what it read from the API (TanStack Query). Fresh for 15 s — a page
 * opened again within that shows what it has without a request; after that it's shown at once and
 * refetched behind it. Coming back to the tab or the network refetches too: what a worker did in the
 * meantime shows without F5.
 *
 * Every write that goes through the API client (onApiChange) — an event taken over, edited, given a
 * new picture or cancelled, a registration, an import started — refreshes what's on screen and marks
 * the rest stale: every write here is a person's click, so that's cheap, and no page can forget to
 * tell another one. Reading a notification refreshes only the notifications.
 */
export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            gcTime: 10 * 60_000,
            refetchOnWindowFocus: true,
            refetchOnReconnect: true,
            retry: 1,
          },
        },
      }),
  )
  useEffect(() => {
    onApiChange((path) => {
      if (path.startsWith('/notifications')) {
        void client.invalidateQueries({ queryKey: queryKeys.notifications.all })
        return
      }
      void client.invalidateQueries()
    })
    return () => onApiChange(null)
  }, [client])
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}
