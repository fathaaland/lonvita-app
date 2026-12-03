import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect, useRouter } from 'expo-router'
import * as Location from 'expo-location'
import { useCallback, useMemo, useState } from 'react'
import {
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { EventCard } from '@/components/EventCard'
import { Logo } from '@/components/Logo'
import { api } from '@/lib/api'
import { distanceKm } from '@/lib/format'
import { mapEvent } from '@/lib/map'
import { useAuth } from '@/providers/auth'
import { colors, fontSize, radius, spacing } from '@/theme'
import type { EventRow } from '@/types'

type Scope = 'all' | 'local'

export default function HomeScreen() {
  const router = useRouter()
  const { profile } = useAuth()
  const [events, setEvents] = useState<EventRow[]>([])
  const [scope, setScope] = useState<Scope>('all')
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null)
  const [locating, setLocating] = useState(false)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (mode: 'initial' | 'refresh' = 'initial') => {
      if (mode === 'refresh') setRefreshing(true)
      setError(null)
      try {
        const municipalityId = scope === 'local' ? profile?.municipality_id : null
        const query = municipalityId ? `?municipality=${encodeURIComponent(municipalityId)}` : ''
        const result = await api.get<{ docs: Parameters<typeof mapEvent>[0][] }>(
          `/events/upcoming${query}`,
          { auth: false },
        )
        setEvents(result.docs.map(mapEvent))
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Akce se nepodařilo načíst.')
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [profile?.municipality_id, scope],
  )

  useFocusEffect(
    useCallback(() => {
      void load()
    }, [load]),
  )

  const toggleNearby = async () => {
    if (coords) {
      setCoords(null)
      return
    }
    setLocating(true)
    try {
      const permission = await Location.requestForegroundPermissionsAsync()
      if (!permission.granted) {
        Alert.alert(
          'Poloha není povolená',
          'Bez přístupu k poloze můžete akce dál procházet, jen je nemůžeme seřadit podle vzdálenosti.',
        )
        return
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      })
      setCoords({ lat: position.coords.latitude, lng: position.coords.longitude })
    } catch {
      Alert.alert('Polohu se nepodařilo zjistit', 'Zkuste to prosím znovu.')
    } finally {
      setLocating(false)
    }
  }

  const items = useMemo(() => {
    const withDistance = events.map((event) => ({
      event,
      distance:
        coords && event.lat != null && event.lng != null
          ? distanceKm(coords, { lat: event.lat, lng: event.lng })
          : null,
    }))
    if (!coords) return withDistance
    return [...withDistance].sort((a, b) => {
      if (a.distance == null) return 1
      if (b.distance == null) return -1
      return a.distance - b.distance
    })
  }, [events, coords])

  const firstName = profile?.full_name?.split(' ')[0]

  const header = (
    <View style={styles.header}>
      <View style={styles.topRow}>
        <Logo size={fontSize.xl} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Oznámení"
          onPress={() => router.push('/notifications')}
          style={styles.bell}
        >
          <Ionicons name="notifications-outline" size={22} color={colors.ink} />
        </Pressable>
      </View>

      <View style={styles.greeting}>
        <Text style={styles.hello}>{firstName ? `Dobrý den, ${firstName}` : 'Dobrý den'}</Text>
        <Text style={styles.subtitle}>Co se ve vašem okolí děje?</Text>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
      >
        <FilterChip
          label="Všechny obce"
          active={scope === 'all'}
          onPress={() => setScope('all')}
        />
        {profile?.municipality_id ? (
          <FilterChip
            label="Moje obec"
            active={scope === 'local'}
            onPress={() => setScope('local')}
          />
        ) : null}
        <FilterChip
          label={coords ? 'Nejbližší' : 'V okolí'}
          icon="navigate-outline"
          active={Boolean(coords)}
          loading={locating}
          onPress={() => void toggleNearby()}
        />
      </ScrollView>

      <View style={styles.sectionRow}>
        <Text style={styles.sectionTitle}>Nadcházející akce</Text>
        {items.length > 0 ? <Text style={styles.count}>{items.length}</Text> : null}
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <Button label="Zkusit znovu" size="sm" variant="secondary" onPress={() => void load()} />
        </View>
      ) : null}
    </View>
  )

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <FlatList
        data={items}
        keyExtractor={(item) => item.event.id}
        ListHeaderComponent={header}
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void load('refresh')}
            tintColor={colors.purple}
          />
        }
        renderItem={({ item }) => (
          <EventCard
            event={item.event}
            distance={item.distance}
            onPress={() => router.push(`/events/${item.event.id}`)}
          />
        )}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListEmptyComponent={
          loading ? (
            <View style={styles.emptyLoader}>
              <Text style={styles.emptyLoaderText}>Načítám akce…</Text>
            </View>
          ) : (
            <EmptyState
              title="Zatím žádné akce"
              message={
                scope === 'local'
                  ? 'Ve vaší obci teď není co navštívit. Zkuste se podívat mezi všechny obce.'
                  : 'Jakmile někdo přidá akci, objeví se tady.'
              }
              action={
                scope === 'local' ? (
                  <Button label="Zobrazit všechny obce" variant="secondary" onPress={() => setScope('all')} />
                ) : null
              }
            />
          )
        }
      />
    </SafeAreaView>
  )
}

function FilterChip({
  label,
  active,
  onPress,
  icon,
  loading,
}: {
  label: string
  active: boolean
  onPress: () => void
  icon?: keyof typeof Ionicons.glyphMap
  loading?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.chip, active && styles.chipActive]}
    >
      {loading ? (
        <Ionicons name="ellipsis-horizontal" size={15} color={colors.purpleDark} />
      ) : icon ? (
        <Ionicons name={icon} size={15} color={active ? colors.purpleDark : colors.inkMuted} />
      ) : null}
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  list: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  header: { paddingTop: spacing.sm, gap: spacing.lg },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  bell: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  greeting: { gap: 4 },
  hello: {
    fontSize: fontSize.xxl,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: -0.8,
  },
  subtitle: { fontSize: fontSize.md, color: colors.inkMuted },
  chips: { gap: spacing.sm, paddingRight: spacing.lg },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipActive: {
    backgroundColor: colors.purplePale,
    borderColor: colors.purpleLight,
  },
  chipText: { fontSize: fontSize.sm, fontWeight: '600', color: colors.inkMuted },
  chipTextActive: { color: colors.purpleDark },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  sectionTitle: { fontSize: fontSize.lg, fontWeight: '800', color: colors.ink },
  count: {
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: colors.purpleDark,
    backgroundColor: colors.purplePale,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  separator: { height: spacing.lg },
  errorBox: {
    backgroundColor: colors.dangerPale,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  errorText: { fontSize: fontSize.sm, color: colors.danger, lineHeight: 20 },
  emptyLoader: { paddingVertical: spacing.xxl, alignItems: 'center' },
  emptyLoaderText: { fontSize: fontSize.sm, color: colors.inkMuted },
})
