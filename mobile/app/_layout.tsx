import 'react-native-gesture-handler'

import { Stack, useRootNavigationState, useRouter, useSegments } from 'expo-router'
import * as Notifications from 'expo-notifications'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'

import { configureNotificationHandling, registerForPushNotifications, routeForNotificationLink } from '@/lib/push'
import { AuthProvider, useAuth } from '@/providers/auth'
import { colors } from '@/theme'

void SplashScreen.preventAutoHideAsync().catch(() => undefined)
configureNotificationHandling()

function RootNavigator() {
  const { status, emailVerificationNeeded } = useAuth()
  const router = useRouter()
  const segments = useSegments()
  const navigationState = useRootNavigationState()
  const lastResponse = Notifications.useLastNotificationResponse()

  const navigateToNotification = (response: Notifications.NotificationResponse | null | undefined) => {
    if (!response) return
    const link = response.notification.request.content.data?.link
    const route = routeForNotificationLink(typeof link === 'string' ? link : null)
    if (route) router.push(route as never)
  }

  // Cold start from a tapped notification, and taps while the app is running.
  useEffect(() => {
    navigateToNotification(lastResponse)
    // Only the response identity matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastResponse])

  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener(navigateToNotification)
    return () => subscription.remove()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router])

  useEffect(() => {
    if (status !== 'loading') void SplashScreen.hideAsync().catch(() => undefined)
  }, [status])

  useEffect(() => {
    if (status === 'signedIn') void registerForPushNotifications()
  }, [status])

  // One place decides where a session belongs — no screen has to remember to guard itself.
  useEffect(() => {
    if (status === 'loading' || !navigationState?.key) return

    const inAuthGroup = segments[0] === '(auth)'
    const onVerifyScreen = segments[0] === 'verify-email'
    const onboarding = segments[0] === 'onboarding'

    // Browsing is public: a signed-out visitor stays in the tabs and may read events, municipalities
    // and categories. Only acting (registering for an event, profile, notifications) asks for an
    // account, and those screens show their own prompt.
    if (status === 'signedIn' && emailVerificationNeeded && !onVerifyScreen) {
      router.replace('/verify-email')
      return
    }
    if (status === 'signedIn' && !emailVerificationNeeded && (inAuthGroup || onVerifyScreen || onboarding)) {
      router.replace('/(tabs)')
    }
  }, [status, emailVerificationNeeded, segments, navigationState?.key, router])

  if (status === 'loading') return null

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="(auth)" />
      <Stack.Screen name="events/[id]" />
      <Stack.Screen name="events/create" options={{ presentation: 'modal' }} />
      <Stack.Screen name="events/edit/[id]" options={{ presentation: 'modal' }} />
      <Stack.Screen name="events/manage/[id]" />
      <Stack.Screen name="admin/index" />
      <Stack.Screen name="verify-email" />
      <Stack.Screen name="profile/edit" options={{ presentation: 'modal' }} />
    </Stack>
  )
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <AuthProvider>
          <StatusBar style="dark" />
          <RootNavigator />
        </AuthProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}
