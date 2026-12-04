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
import { EventFeedbackSheet } from '@/components/EventFeedbackSheet'
import { SignInPrompt } from '@/components/SignInPrompt'
import { api, where } from '@/lib/api'
import { loadOrganizedEvents } from '@/lib/events'
import { loadMyFeedbackRegistrationIds, mayRateEvent } from '@/lib/feedback'
import { isPast } from '@/lib/format'
import { mapMyRegistration, type RawRegistrationWithEvent } from '@/lib/map'
import { useAuth } from '@/providers/auth'
import { colors, fontSize, radius, spacing } from '@/theme'
import type { EventRow, MyRegistration } from '@/types'

type Segment = 'upcoming' | 'past' | 'organized'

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
  const {
    user,
    administeredMunicipalityIds,
    isOrganizer,
    isSuperAdmin,
  } = useAuth()
  const [registrations, setRegistrations] = useState<MyRegistration[]>([])
  const [organized, setOrganized] = useState<EventRow[]>([])
  const [feedbackDone, setFeedbackDone] = useState<Set<string>>(new Set())
  const [feedbackRegistration, setFeedbackRegistration] = useState<MyRegistration | null>(null)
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
        const [registrationResult, organizedRows] = await Promise.all([
          api.get<{ docs: RawRegistrationWithEvent[] }>(`/registrations?${query}`),
          loadOrganizedEvents(user.id, administeredMunicipalityIds),
        ])
        const mapped = registrationResult.docs.map(mapMyRegistration)
        setRegistrations(mapped)
        setOrganized(organizedRows)
        const rateableIds = mapped.filter((registration) => mayRateEvent(registration)).map((registration) => registration.id)
        setFeedbackDone(
          rateableIds.length > 0
            ? await loadMyFeedbackRegistrationIds(rateableIds).catch(() => new Set<string>())
            : new Set<string>(),
        )
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Vaše akce se nepodařilo načíst.')
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [administeredMunicipalityIds, user],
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
    if (segment === 'organized') return []
    return segment === 'upcoming' ? upcoming : past
  }, [registrations, segment])

  const organizedItems = useMemo(
    () =>
      [...organized].sort(
        (a, b) => new Date(b.date_time).getTime() - new Date(a.date_time).getTime(),
      ),
    [organized],
  )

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
        <View style={styles.titleRow}>
          <View style={styles.titleText}>
            <Text style={styles.title}>Moje akce</Text>
            <Text style={styles.subtitle}>
              {segment === 'organized'
                ? 'Akce, které pořádáte nebo spolupořádáte.'
                : 'Všechno, na co jste se přihlásili.'}
            </Text>
          </View>
          {isOrganizer || isSuperAdmin ? (
            <Button
              label="Vytvořit"
              size="sm"
              icon="add"
              onPress={() => router.push('/events/create')}
            />
          ) : null}
        </View>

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
          <SegmentButton
            label="Pořádám"
            active={segment === 'organized'}
            onPress={() => setSegment('organized')}
          />
        </View>
      </View>

      {segment === 'organized' ? (
        <FlatList
          data={organizedItems}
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
            const past = isPast(item.date_time)
            return (
              <View style={styles.cardWrap}>
                <View style={styles.statusRow}>
                  {item.is_draft ? <Chip label="Koncept" tone="neutral" /> : null}
                  {item.status === 'cancelled' ? <Chip label="Zrušeno" tone="danger" /> : null}
                  {!item.is_draft && item.status !== 'cancelled' && past ? (
                    <Chip label="Proběhlo" tone="neutral" />
                  ) : null}
                  {!item.is_draft && item.status !== 'cancelled' && !past ? (
                    <Chip label="Pořádám" tone="purple" />
                  ) : null}
                </View>
                <EventCard event={item} onPress={() => router.push(`/events/${item.id}`)} />
                <View style={styles.organizerActions}>
                  <Button
                    label="Spravovat"
                    size="sm"
                    variant="secondary"
                    icon="settings-outline"
                    onPress={() => router.push(`/events/manage/${item.id}`)}
                    style={styles.organizerButton}
                  />
                  {item.status !== 'finished' ? (
                    <Button
                      label="Upravit"
                      size="sm"
                      variant="ghost"
                      icon="create-outline"
                      onPress={() => router.push(`/events/edit/${item.id}`)}
                      style={styles.organizerButton}
                    />
                  ) : null}
                </View>
              </View>
            )
          }}
          ListEmptyComponent={
            loading ? (
              <Text style={styles.loading}>Načítám vaše akce…</Text>
            ) : error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
                <Button
                  label="Zkusit znovu"
                  size="sm"
                  variant="secondary"
                  onPress={() => void load()}
                />
              </View>
            ) : (
              <EmptyState
                title="Zatím nepořádáte žádnou akci"
                message="Vytvořte první akci a přihlášení se objeví tady i s možností je spravovat."
                action={
                  isOrganizer || isSuperAdmin ? (
                    <Button
                      label="Vytvořit akci"
                      variant="secondary"
                      onPress={() => router.push('/events/create')}
                    />
                  ) : null
                }
              />
            )
          }
        />
      ) : (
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
              {segment === 'past' && mayRateEvent(item) && !feedbackDone.has(item.id) ? (
                <Button
                  label="Ohodnotit akci"
                  size="sm"
                  variant="secondary"
                  icon="star-outline"
                  onPress={() => setFeedbackRegistration(item)}
                />
              ) : null}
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
      )}
      <EventFeedbackSheet
        registration={feedbackRegistration}
        onClose={() => setFeedbackRegistration(null)}
        onSubmitted={(registrationId) => {
          setFeedbackDone((current) => new Set(current).add(registrationId))
          setFeedbackRegistration(null)
        }}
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
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  titleText: { flex: 1, gap: spacing.xs },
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
  organizerActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  organizerButton: { flex: 1 },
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
