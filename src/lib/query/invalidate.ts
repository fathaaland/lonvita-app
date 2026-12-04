import type { QueryClient } from '@tanstack/react-query'

import { queryKeys } from './keys'

/**
 * After an event was created, changed, taken over from the import, cancelled or got a new picture:
 * every list, detail and dashboard showing events is refetched — those on screen at once, the rest
 * the next time they're shown. No page has to know which other pages list the event.
 */
export const invalidateEvents = (client: QueryClient) =>
  client.invalidateQueries({ queryKey: queryKeys.events.all })

/** After an import was started or decided: the panel, its badge — and the events it may have added. */
export const invalidateImports = (client: QueryClient) =>
  Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.imports.all }),
    client.invalidateQueries({ queryKey: queryKeys.events.all }),
  ])

/** Something the worker tells about by a notification may have arrived. */
export const invalidateNotifications = (client: QueryClient) =>
  client.invalidateQueries({ queryKey: queryKeys.notifications.all })
