import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useMemo, useState } from 'react'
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
import { Chip } from '@/components/Chip'
import { EmptyState } from '@/components/EmptyState'
import { EventCard } from '@/components/EventCard'
import { SignInPrompt } from '@/components/SignInPrompt'
import { api, where } from '@/lib/api'
import { isPast } from '@/lib/format'
import { mapMyRegistration, type RawRegistrationWithEvent } from '@/lib/map'
import { useAuth } from '@/providers/auth'
import { colors, fontSize, radius, spacing } from '@/theme'
import type { MyRegistration } from '@/types'

type Segment = 'upcoming' | 'past'

const STATUS: Record<
  MyRegistration['status'],
  { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }
> = {
  approved: { label: 'Přihlášeno', tone: 'success' },
  pending: { label: 'Čeká na schválení', tone: 'warning' },
  rejected: { label: 'Zamítnuto', tone: 'danger' },
  cancelled: { label: 'Odhlášeno', tone: 'neutral' },
}

export default function MyEventsScreen() {
  const router = useRouter()
  const { user } = useAuth()
  const [registrations, setRegistrations] = useState<MyRegistration[]>([])
  const [segment, setSegment] = useState<Segment>('upcoming')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (mode: 'initial' | 'refresh' = 'initial') => {
      if (!user) return
      if (mode === 'refresh') setRefreshing(true)
      setError(null)
      try {
        const query = `${where({ user: user.id })}&depth=2&limit=200`
        const result = await api.get<{ docs: RawRegistrationWithEvent[] }>(`/registrations?${query}`)
        setRegistrations(result.docs.map(mapMyRegistration))
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Vaše akce se nepodařilo načíst.')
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

  const items = useMemo(() => {
    const visible = registrations.filter(
      (registration) => registration.events && registration.status !== 'cancelled',
    )
    const upcoming = visible
      .filter((registration) => !isPast(registration.events!.date_time))
      .sort(
        (a, b) =>
          new Date(a.events!.date_time).getTime() - new Date(b.events!.date_time).getTime(),
      )
    const past = visible
      .filter((registration) => isPast(registration.events!.date_time))
      .sort(
        (a, b) =>
          new Date(b.events!.date_time).getTime() - new Date(a.events!.date_time).getTime(),
      )
    return segment === 'upcoming' ? upcoming : past
  }, [registrations, segment])

  if (!user) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <View style={styles.header}>
          <Text style={styles.title}>Moje akce</Text>
          <Text style={styles.subtitle}>Přihlaste se a mějte všechny své akce na jednom místě.</Text>
        </View>
        <SignInPrompt
          icon="ticket-outline"
          title="Vaše akce po přihlášení"
          message="Po přihlášení tu najdete přihlášky, jejich stav i proběhlé akce."
        />
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <Text style={styles.title}>Moje akce</Text>
        <Text style={styles.subtitle}>Všechno, na co jste se přihlásili.</Text>

        <View style={styles.segment}>
          <SegmentButton
            label="Nadcházející"
            active={segment === 'upcoming'}
            onPress={() => setSegment('upcoming')}
          />
          <SegmentButton
            label="Proběhlé"
            active={segment === 'past'}
            onPress={() => setSegment('past')}
          />
        </View>
      </View>

      <FlatList
        data={items}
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
        renderItem={({ item }) => {
          const status = STATUS[item.status]
          return (
            <View style={styles.cardWrap}>
              <View style={styles.statusRow}>
                <Chip label={status.label} tone={status.tone} />
                {item.role === 'volunteer' ? <Chip label="Dobrovolník" tone="purple" /> : null}
              </View>
              <EventCard
                event={item.events!}
                onPress={() => router.push(`/events/${item.events!.id}`)}
              />
            </View>
          )
        }}
        ListEmptyComponent={
          loading ? (
            <Text style={styles.loading}>Načítám vaše akce…</Text>
          ) : error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
              <Button label="Zkusit znovu" size="sm" variant="secondary" onPress={() => void load()} />
            </View>
          ) : (
            <EmptyState
              title={segment === 'upcoming' ? 'Zatím nic v plánu' : 'Zatím žádné proběhlé akce'}
              message={
                segment === 'upcoming'
                  ? 'Přihlaste se na akci a objeví se tady i s detaily.'
                  : 'Až se zúčastníte první akce, najdete ji tady.'
              }
              action={
                segment === 'upcoming' ? (
                  <Button
                    label="Prohlédnout akce"
                    variant="secondary"
                    onPress={() => router.push('/')}
                  />
                ) : null
              }
            />
          )
        }
      />
    </SafeAreaView>
  )
}

function SegmentButton({
  label,
  active,
  onPress,
}: {
  label: string
  active: boolean
  onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.segmentButton, active && styles.segmentButtonActive]}
    >
      <Text style={[styles.segmentText, active && styles.segmentTextActive]}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
    gap: spacing.sm,
  },
  title: {
    fontSize: fontSize.xxl,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: -0.8,
  },
  subtitle: { fontSize: fontSize.md, color: colors.inkMuted },
  segment: {
    flexDirection: 'row',
    backgroundColor: colors.sandPale,
    borderRadius: radius.pill,
    padding: 4,
    marginTop: spacing.sm,
    alignSelf: 'flex-start',
  },
  segmentButton: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
  },
  segmentButtonActive: { backgroundColor: colors.surface },
  segmentText: { fontSize: fontSize.sm, fontWeight: '600', color: colors.inkMuted },
  segmentTextActive: { color: colors.ink, fontWeight: '700' },
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
  cardWrap: { gap: spacing.sm },
  statusRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: 2 },
  separator: { height: spacing.lg },
  loading: { fontSize: fontSize.sm, color: colors.inkMuted, paddingVertical: spacing.xxl, textAlign: 'center' },
  errorBox: {
    backgroundColor: colors.dangerPale,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  errorText: { fontSize: fontSize.sm, color: colors.danger, lineHeight: 20 },
})
