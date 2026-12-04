import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { useMemo, useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'

import { Chip } from '@/components/Chip'
import { EmptyState } from '@/components/EmptyState'
import {
  cancelMunicipalityEvent,
  type AdminEventRow,
  type MunicipalityDashboard,
} from '@/lib/admin'
import { isUnlimitedCapacity } from '@/lib/event-constants'
import { formatLongDate } from '@/lib/format'
import { colors, fontSize, radius, spacing } from '@/theme'

type Filter = 'upcoming' | 'past' | 'all'

type Props = {
  dashboard: MunicipalityDashboard
  onChanged: () => void
}

/** Every event of the obec — the web's "Akce" tab. Its admins may edit an event or cancel it;
 * cancelling a co-organized one waits for the others' consent and happens from the detail. */
export function AdminEvents({ dashboard, onChanged }: Props) {
  const router = useRouter()
  const [filter, setFilter] = useState<Filter>('upcoming')
  const [busyId, setBusyId] = useState<string | null>(null)

  const categories = useMemo(
    () => new Map(dashboard.categories.map((category) => [category.id, category])),
    [dashboard.categories],
  )

  const filtered = useMemo(() => {
    const now = Date.now()
    return dashboard.events
      .filter((event) => {
        const starts = new Date(event.date_time).getTime()
        if (filter === 'upcoming') return starts >= now
        if (filter === 'past') return starts < now
        return true
      })
      .sort((a, b) =>
        filter === 'past'
          ? new Date(b.date_time).getTime() - new Date(a.date_time).getTime()
          : new Date(a.date_time).getTime() - new Date(b.date_time).getTime(),
      )
  }, [dashboard.events, filter])

  const cancel = (event: AdminEventRow) => {
    Alert.alert(
      `Zrušit akci „${event.title}“?`,
      'Akce se zruší a přihlášení účastníci dostanou oznámení. Tohle nejde vrátit.',
      [
        { text: 'Zpět', style: 'cancel' },
        {
          text: 'Zrušit akci',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusyId(event.id)
              try {
                await cancelMunicipalityEvent(event.id)
                Alert.alert('Akce zrušena')
                onChanged()
              } catch (cause) {
                Alert.alert(
                  'Akci se nepodařilo zrušit',
                  cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
                )
              } finally {
                setBusyId(null)
              }
            })()
          },
        },
      ],
    )
  }

  const filters: { value: Filter; label: string }[] = [
    { value: 'upcoming', label: 'Nadcházející' },
    { value: 'past', label: 'Proběhlé' },
    { value: 'all', label: 'Vše' },
  ]

  return (
    <View style={styles.wrap}>
      <View style={styles.segments}>
        {filters.map((option) => {
          const active = option.value === filter
          return (
            <Text
              key={option.value}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => setFilter(option.value)}
              style={[styles.segment, active && styles.segmentActive]}
            >
              {option.label}
            </Text>
          )
        })}
      </View>

      {filtered.length === 0 ? (
        <EmptyState title="Žádné akce" message="V této kategorii obec zatím nic nemá." />
      ) : (
        filtered.map((event) => {
          const unlimited = isUnlimitedCapacity(event.capacity)
          const fill = unlimited
            ? 0
            : event.capacity > 0
              ? Math.round((event.approved / event.capacity) * 100)
              : 0
          const finished = event.status === 'finished' || event.status === 'cancelled'
          return (
            <Pressable
              key={event.id}
              accessibilityRole="button"
              onPress={() => router.push(`/events/${event.id}`)}
              style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
            >
              <View style={styles.cardMain}>
                <Text style={styles.title} numberOfLines={2}>
                  {event.title}
                </Text>
                <View style={styles.metaRow}>
                  <Text style={styles.meta}>{formatLongDate(event.date_time)}</Text>
                  {event.category_ids.map((id) => {
                    const category = categories.get(id)
                    return category ? (
                      <Chip key={id} label={category.name} tone="purple" />
                    ) : null
                  })}
                  {event.is_volunteering ? <Chip label="Dobrovolnictví" tone="success" /> : null}
                  {event.organizer_name ? (
                    <Text style={styles.meta} numberOfLines={1}>
                      · {event.organizer_name}
                    </Text>
                  ) : null}
                </View>
              </View>

              <View style={styles.counts}>
                <Text style={styles.count}>
                  {unlimited ? event.approved : `${event.approved}/${event.capacity}`}
                </Text>
                <Text style={styles.countHint}>{unlimited ? 'bez limitu' : `${fill} %`}</Text>
              </View>

              {finished ? (
                <View style={styles.actionsPlaceholder} />
              ) : (
                <View style={styles.actions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Upravit akci"
                    hitSlop={6}
                    onPress={() => router.push(`/events/edit/${event.id}`)}
                    style={styles.iconButton}
                  >
                    <Ionicons name="pencil" size={17} color={colors.inkMuted} />
                  </Pressable>
                  {!event.deletion_needs_consent ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Zrušit akci"
                      disabled={busyId === event.id}
                      hitSlop={6}
                      onPress={() => cancel(event)}
                      style={styles.iconButton}
                    >
                      <Ionicons name="close-circle-outline" size={18} color={colors.danger} />
                    </Pressable>
                  ) : null}
                </View>
              )}
            </Pressable>
          )
        })
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  segments: {
    flexDirection: 'row',
    gap: 2,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: 3,
  },
  segment: {
    flex: 1,
    textAlign: 'center',
    paddingVertical: 8,
    borderRadius: radius.sm,
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: colors.inkMuted,
    overflow: 'hidden',
  },
  segmentActive: { backgroundColor: colors.surface, color: colors.ink },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  cardPressed: { opacity: 0.8 },
  cardMain: { flex: 1, gap: 4 },
  title: { fontSize: fontSize.sm, fontWeight: '700', color: colors.ink },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5, flexWrap: 'wrap' },
  meta: { fontSize: fontSize.xs, color: colors.inkMuted },
  counts: { alignItems: 'flex-end', minWidth: 54 },
  count: { fontSize: fontSize.sm, fontWeight: '800', color: colors.ink },
  countHint: { fontSize: 11, fontWeight: '700', color: colors.inkMuted },
  actions: { flexDirection: 'row', gap: 2 },
  actionsPlaceholder: { width: 64 },
  iconButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
