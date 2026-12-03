import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useState } from 'react'
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { SignInPrompt } from '@/components/SignInPrompt'
import { api, where } from '@/lib/api'
import { formatDate, formatTime } from '@/lib/format'
import { mapNotification } from '@/lib/map'
import { routeForNotificationLink } from '@/lib/push'
import { useAuth } from '@/providers/auth'
import { colors, fontSize, radius, spacing } from '@/theme'
import type { NotificationRow } from '@/types'

export default function NotificationsScreen() {
  const router = useRouter()
  const { user } = useAuth()
  const [notifications, setNotifications] = useState<NotificationRow[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (mode: 'initial' | 'refresh' = 'initial') => {
      if (!user) return
      if (mode === 'refresh') setRefreshing(true)
      setError(null)
      try {
        const result = await api.get<{
          docs: {
            id: number
            title: string
            message: string
            link?: string | null
            readAt?: string | null
            createdAt: string
          }[]
        }>(`/notifications?${where({ user: user.id })}&sort=-createdAt&limit=100&depth=0`)
        setNotifications(result.docs.map(mapNotification))
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Oznámení se nepodařilo načíst.')
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [user],
  )

  useFocusEffect(
    useCallback(() => {
      void load()
    }, [load]),
  )

  const open = async (notification: NotificationRow) => {
    if (!notification.read) {
      setNotifications((current) =>
        current.map((row) => (row.id === notification.id ? { ...row, read: true } : row)),
      )
      try {
        await api.patch(`/notifications/${notification.id}`, { readAt: new Date().toISOString() })
      } catch {
        // The row stays visually read; the next load will tell the truth.
      }
    }
    const route = routeForNotificationLink(notification.link)
    if (route) router.push(route as never)
  }

  const markAll = async () => {
    if (!user || notifications.every((row) => row.read)) return
    setNotifications((current) => current.map((row) => ({ ...row, read: true })))
    try {
      await api.patch(
        `/notifications?${where({ user: user.id })}&where[readAt][exists]=false`,
        { readAt: new Date().toISOString() },
      )
    } catch {
      await load('refresh')
    }
  }

  const unread = notifications.filter((row) => !row.read).length

  if (!user) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <View style={styles.header}>
          <Text style={styles.title}>Oznámení</Text>
          <Text style={styles.subtitle}>Novinky o vašich akcích a obci.</Text>
        </View>
        <SignInPrompt
          icon="notifications-outline"
          title="Oznámení po přihlášení"
          message="Sem dorazí schválení přihlášky, změny akcí i zprávy od pořadatelů."
        />
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <View>
            <Text style={styles.title}>Oznámení</Text>
            <Text style={styles.subtitle}>
              {unread > 0 ? `${unread} nepřečtených` : 'Vše přečteno'}
            </Text>
          </View>
          {unread > 0 ? (
            <Pressable onPress={() => void markAll()} hitSlop={8}>
              <Text style={styles.markAll}>Označit vše</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      <FlatList
        data={notifications}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void load('refresh')}
            tintColor={colors.purple}
          />
        }
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => void open(item)}
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
          >
            <View style={[styles.dot, item.read && styles.dotRead]} />
            <View style={styles.rowBody}>
              <Text style={[styles.rowTitle, !item.read && styles.rowTitleUnread]} numberOfLines={2}>
                {item.title}
              </Text>
              <Text style={styles.rowMessage} numberOfLines={3}>
                {item.message}
              </Text>
              <Text style={styles.rowTime}>
                {formatDate(item.created_at)} · {formatTime(item.created_at)}
              </Text>
            </View>
            {item.link ? (
              <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
            ) : null}
          </Pressable>
        )}
        ListEmptyComponent={
          loading ? (
            <Text style={styles.loading}>Načítám oznámení…</Text>
          ) : error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
              <Button label="Zkusit znovu" size="sm" variant="secondary" onPress={() => void load()} />
            </View>
          ) : (
            <EmptyState
              title="Žádná oznámení"
              message="Sem dorazí zprávy o vašich akcích, změnách a novinkách z obce."
            />
          )
        }
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: fontSize.xxl,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: -0.8,
  },
  subtitle: { fontSize: fontSize.sm, color: colors.inkMuted, marginTop: 2 },
  markAll: { fontSize: fontSize.sm, fontWeight: '700', color: colors.purpleDark },
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  rowPressed: { opacity: 0.9 },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.purple,
    marginTop: 7,
  },
  dotRead: { backgroundColor: 'transparent' },
  rowBody: { flex: 1, gap: 4 },
  rowTitle: { fontSize: fontSize.md, fontWeight: '600', color: colors.ink, lineHeight: 21 },
  rowTitleUnread: { fontWeight: '800' },
  rowMessage: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  rowTime: { fontSize: fontSize.xs, color: colors.inkFaint, marginTop: 2 },
  separator: { height: spacing.sm },
  loading: { fontSize: fontSize.sm, color: colors.inkMuted, paddingVertical: spacing.xxl, textAlign: 'center' },
  errorBox: {
    backgroundColor: colors.dangerPale,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  errorText: { fontSize: fontSize.sm, color: colors.danger, lineHeight: 20 },
})
