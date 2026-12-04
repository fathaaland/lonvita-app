import type { Payload } from 'payload'

import { logger, serializeError } from '@/lib/logger'

/**
 * Push delivery through Expo's push service, which fans out to APNs (iOS) and FCM (Android).
 * Best-effort on purpose: an in-app notification is already written, and a phone that is offline
 * or has uninstalled the app must never make the operation that triggered it fail.
 */

type PushMessage = {
  to: string
  title: string
  body: string
  data?: Record<string, unknown>
  sound?: 'default'
  channelId?: string
}

type ExpoTicket = {
  status?: 'ok' | 'error'
  details?: { error?: string }
}

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send'
const CHUNK = 100

const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** Sends one in-app notification's content to every live device of its recipient. */
export async function sendPushToUser(
  payload: Payload,
  userId: number | string,
  input: { title: string; message: string; link?: string | null },
): Promise<void> {
  const devices = await payload.find({
    collection: 'device-tokens',
    where: {
      and: [{ user: { equals: userId } }, { revokedAt: { exists: false } }],
    },
    depth: 0,
    limit: 500,
    overrideAccess: true,
  })
  const tokens = devices.docs.map((device) => device.token).filter(Boolean)
  if (tokens.length === 0) return

  const messages: PushMessage[] = tokens.map((token) => ({
    to: token,
    title: input.title,
    body: input.message,
    sound: 'default',
    channelId: 'default',
    data: input.link ? { link: input.link } : {},
  }))

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Accept-Encoding': 'gzip, deflate',
    'Content-Type': 'application/json',
  }
  if (process.env.EXPO_ACCESS_TOKEN) {
    headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`
  }

  for (const batch of chunk(messages, CHUNK)) {
    try {
      const response = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) {
        logger.warn('Push request refused', {
          event: 'notifications.push_refused',
          status: response.status,
          userId,
        })
        continue
      }

      const body = (await response.json().catch(() => null)) as { data?: ExpoTicket[] } | null
      const tickets = body?.data ?? []
      for (let i = 0; i < tickets.length; i += 1) {
        const ticket = tickets[i]
        if (ticket?.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') {
          const token = batch[i]?.to
          if (!token) continue
          await payload
            .update({
              collection: 'device-tokens',
              where: { token: { equals: token } },
              data: { revokedAt: new Date().toISOString() },
              overrideAccess: true,
            })
            .catch(() => undefined)
        }
      }
    } catch (error) {
      logger.warn('Push delivery failed', {
        event: 'notifications.push_failed',
        userId,
        ...serializeError(error),
      })
    }
  }
}
