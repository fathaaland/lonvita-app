import Constants from 'expo-constants'
import * as Device from 'expo-device'
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'

import { api } from '@/lib/api'
import { savePushToken } from '@/lib/storage'

/** Expo's push service carries the message to APNs (iOS) and FCM (Android). The app only ever sees
 * an opaque ExpoPushToken; the account it belongs to is registered with our API. */

const CHANNEL_ID = 'default'

export function configureNotificationHandling(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  })
}

function projectId(): string | undefined {
  const fromEnv = process.env.EXPO_PUBLIC_EAS_PROJECT_ID
  if (fromEnv) return fromEnv
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId
}

/** True when the person has allowed notifications on this device. */
export async function hasNotificationPermission(): Promise<boolean> {
  const permissions = await Notifications.getPermissionsAsync()
  return permissions.granted || permissions.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL
}

export async function requestNotificationPermission(): Promise<boolean> {
  const existing = await Notifications.getPermissionsAsync()
  if (existing.granted) return true
  const requested = await Notifications.requestPermissionsAsync()
  return requested.granted || requested.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL
}

/**
 * Asks for permission (when needed), obtains the Expo push token, and registers it with the API.
 * Safe to call on every launch: the server updates `lastSeenAt` and revives a token that rotated.
 * Returns null on a simulator, when permission was refused, or when the project isn't configured
 * yet — never throws, because notifications must not block the app.
 */
export async function registerForPushNotifications(): Promise<string | null> {
  if (!Device.isDevice) return null

  try {
    const allowed = await requestNotificationPermission()
    if (!allowed) return null

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
        name: 'Obecné',
        importance: Notifications.AndroidImportance.DEFAULT,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#C471C5',
      })
    }

    const id = projectId()
    const token = id
      ? await Notifications.getExpoPushTokenAsync({ projectId: id })
      : await Notifications.getExpoPushTokenAsync()

    await api.post('/notifications/device-tokens', {
      token: token.data,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      appVersion: Constants.expoConfig?.version ?? undefined,
    })
    await savePushToken(token.data)
    return token.data
  } catch {
    return null
  }
}

/** Sign-out: stop pushes to this phone without throwing away the (revoked) row server-side. */
export async function unregisterPushToken(token: string | null): Promise<void> {
  if (!token) return
  try {
    await api.del(`/notifications/device-tokens?token=${encodeURIComponent(token)}`)
  } catch {
    // Sign-out must succeed even when the network doesn't.
  }
  await savePushToken(null)
}

/** In-app links look like `/akce/12`; the native routes are `/events/12`. */
export function routeForNotificationLink(link: string | null | undefined): string | null {
  if (!link) return null
  const event = /^\/akce\/(\d+)/.exec(link)
  if (event?.[1]) return `/events/${event[1]}`
  if (link.startsWith('/oznameni')) return '/notifications'
  if (link.startsWith('/moje-akce')) return '/my-events'
  if (link.startsWith('/profil')) return '/profile'
  return null
}
