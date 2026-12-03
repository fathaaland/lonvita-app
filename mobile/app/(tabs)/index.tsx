import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect, useRouter } from 'expo-router'
import * as Location from 'expo-location'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { EventCard } from '@/components/EventCard'
import { Logo } from '@/components/Logo'
import { PickerSheet } from '@/components/PickerSheet'
import { api } from '@/lib/api'
import { distanceKm, isPast, isThisWeek, isToday } from '@/lib/format'
import { mapEvent, type RawEvent } from '@/lib/map'
import { loadCategories, loadMunicipalities, loadRegionMunicipalityIds } from '@/lib/reference'
import { useAuth } from '@/providers/auth'
import { colors, fontSize, radius, spacing } from '@/theme'
import type { CategoryRow, EventRow, MunicipalityRow } from '@/types'

const ALL = 'all'
type DateFilter = 'all' | 'today' | 'week'

export default function HomeScreen() {
  const router = useRouter()
  const { user, profile } = useAuth()

  const [events, setEvents] = useState<EventRow[]>([])
  const [municipalities, setMunicipalities] = useState<MunicipalityRow[]>([])
  const [categories, setCategories] = useState<CategoryRow[]>([])
  const [viewing, setViewing] = useState<string>(ALL)
  const [dateFilter, setDateFilter] = useState<DateFilter>('all')
  const [categoryId, setCategoryId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null)
  const [locating, setLocating] = useState(false)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // A pick beats the profile's home obec for the rest of the session; a different account starts
  // from its own home again. The ref makes sure a profile refresh doesn't undo a switch.
  const pickedHere = useRef(false)
  const lastUser = useRef<string | null>(null)
  useEffect(() => {
    if (user?.id === lastUser.current) return
    lastUser.current = user?.id ?? null
    pickedHere.current = false
    setViewing(ALL)
  }, [user?.id])

  useEffect(() => {
    if (pickedHere.current) return
    if (profile?.municipality_id) setViewing(profile.municipality_id)
  }, [profile?.municipality_id])

  useEffect(() => {
    let active = true
    void Promise.all([
      loadMunicipalities().catch(() => []),
      loadCategories().catch(() => []),
    ]).then(([municipalityRows, categoryRows]) => {
      if (!active) return
      setMunicipalities(municipalityRows)
      setCategories(categoryRows)
    })
    return () => {
      active = false
    }
  }, [])

  const fetchEvents = useCallback(
    async (municipalityId: string) => {
      const ids = municipalityId === ALL ? null : await loadRegionMunicipalityIds(municipalityId)
      const params = new URLSearchParams()
      for (const id of ids ?? []) params.append('municipality', id)
      const query = params.toString()
      const result = await api.get<{ docs: RawEvent[] }>(
        `/events/upcoming${query ? `?${query}` : ''}`,
        { auth: false },
      )
      return result.docs.map(mapEvent)
    },
    [],
  )

  const load = useCallback(
    async (mode: 'initial' | 'refresh' = 'initial', municipalityId = viewing) => {
      if (mode === 'refresh') setRefreshing(true)
      setError(null)
      try {
        setEvents(await fetchEvents(municipalityId))
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Akce se nepodařilo načíst.')
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [fetchEvents, viewing],
  )

  useFocusEffect(
    useCallback(() => {
      void load('initial')
    }, [load]),
  )

  const switchMunicipality = (next: string) => {
    pickedHere.current = true
    setViewing(next)
    setSwitcherOpen(false)
  }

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

  const municipalityNames = useMemo(
    () => new Map(municipalities.map((row) => [row.id, row.name])),
    [municipalities],
  )
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return events.filter((event) => {
      if (categoryId && !(event.category_ids ?? []).includes(categoryId)) return false
      if (dateFilter === 'today' && !isToday(event.date_time)) return false
      if (dateFilter === 'week' && !isThisWeek(event.date_time)) return false
      if (needle) {
        const haystack = `${event.title} ${event.location_text}`.toLowerCase()
        if (!haystack.includes(needle)) return false
      }
      return !isPast(event.date_time)
    })
  }, [events, categoryId, dateFilter, search])

  const recommended = useMemo(() => {
    if (dateFilter !== 'all' || categoryId || search.trim()) return []
    const interests = new Set(profile?.interests ?? [])
    if (interests.size === 0) return []
    return [...events]
      .filter((event) => event.category_ids.some((id) => interests.has(id)))
      .sort((a, b) => new Date(a.date_time).getTime() - new Date(b.date_time).getTime())
      .slice(0, 4)
  }, [events, profile?.interests, dateFilter, categoryId, search])

  const items = useMemo(() => {
    const withDistance = filtered.map((event) => ({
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
  }, [filtered, coords])

  const viewingName =
    viewing === ALL ? 'Všechny obce' : (municipalityNames.get(viewing) ?? 'Vyberte obec')
  const firstName = profile?.full_name?.split(' ')[0]
  const showMunicipalityOnCard = viewing === ALL

  const header = (
    <View style={styles.header}>
      <View style={styles.topRow}>
        <Logo size={fontSize.xl} />
        {user ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Oznámení"
            onPress={() => router.push('/notifications')}
            style={styles.bell}
          >
            <Ionicons name="notifications-outline" size={22} color={colors.ink} />
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/(auth)/login')}
            style={styles.signIn}
          >
            <Text style={styles.signInText}>Přihlásit se</Text>
          </Pressable>
        )}
      </View>

      <View style={styles.greeting}>
        <Text style={styles.hello}>{firstName ? `Dobrý den, ${firstName}` : 'Dobrý den'}</Text>
        <Text style={styles.subtitle}>
          {user ? 'Vyberte si akci a přihlaste se.' : 'Procházejte akce i bez přihlášení.'}
        </Text>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Změnit obec, teď ${viewingName}`}
        onPress={() => setSwitcherOpen(true)}
        style={styles.municipalityButton}
      >
        <Ionicons
          name={viewing === ALL ? 'globe-outline' : 'location-outline'}
          size={18}
          color={colors.purpleDark}
        />
        <Text style={styles.municipalityText} numberOfLines={1}>
          {viewingName}
        </Text>
        <Ionicons name="chevron-down" size={16} color={colors.inkMuted} />
      </Pressable>

      <View style={styles.searchRow}>
        <Ionicons name="search-outline" size={18} color={colors.inkMuted} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Hledat akci nebo místo…"
          placeholderTextColor={colors.inkFaint}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          style={styles.searchInput}
        />
        {search ? (
          <Pressable onPress={() => setSearch('')} hitSlop={8} accessibilityLabel="Zrušit hledání">
            <Ionicons name="close-circle" size={18} color={colors.inkFaint} />
          </Pressable>
        ) : null}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        <FilterChip label="Všechny" active={dateFilter === 'all'} onPress={() => setDateFilter('all')} />
        <FilterChip label="Dnes" active={dateFilter === 'today'} onPress={() => setDateFilter('today')} />
        <FilterChip
          label="Tento týden"
          active={dateFilter === 'week'}
          onPress={() => setDateFilter('week')}
        />
        <FilterChip
          label={coords ? 'Nejbližší' : 'V okolí'}
          icon="navigate-outline"
          active={Boolean(coords)}
          loading={locating}
          onPress={() => void toggleNearby()}
        />
      </ScrollView>

      {categories.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <FilterChip
            label="Vše"
            small
            active={categoryId === null}
            onPress={() => setCategoryId(null)}
          />
          {categories.map((category) => (
            <FilterChip
              key={category.id}
              label={category.name}
              small
              active={categoryId === category.id}
              onPress={() => setCategoryId(categoryId === category.id ? null : category.id)}
            />
          ))}
        </ScrollView>
      ) : null}

      {recommended.length > 0 ? (
        <View style={styles.recommended}>
          <View style={styles.sectionRow}>
            <Ionicons name="sparkles-outline" size={18} color={colors.purpleDark} />
            <Text style={styles.sectionTitle}>Doporučené pro vás</Text>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.recommendedRow}
          >
            {recommended.map((event) => (
              <View key={event.id} style={styles.recommendedCard}>
                <EventCard
                  event={event}
                  municipalityName={
                    showMunicipalityOnCard ? municipalityNames.get(event.municipality_id ?? '') : null
                  }
                  onPress={() => router.push(`/events/${event.id}`)}
                />
              </View>
            ))}
          </ScrollView>
        </View>
      ) : null}

      <View style={styles.sectionRow}>
        <Text style={styles.sectionTitle}>
          {dateFilter === 'today' ? 'Dnes' : dateFilter === 'week' ? 'Tento týden' : 'Nadcházející akce'}
        </Text>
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
        keyboardShouldPersistTaps="handled"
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
            municipalityName={
              showMunicipalityOnCard ? municipalityNames.get(item.event.municipality_id ?? '') : null
            }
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
              title="Žádné akce"
              message={
                search || categoryId || dateFilter !== 'all'
                  ? 'Tomuto filtru teď nic neodpovídá. Zkuste jiný filtr nebo hledání.'
                  : 'Jakmile někdo přidá akci, objeví se tady.'
              }
              action={
                search || categoryId || dateFilter !== 'all' ? (
                  <Button
                    label="Zobrazit vše"
                    variant="secondary"
                    onPress={() => {
                      setSearch('')
                      setCategoryId(null)
                      setDateFilter('all')
                    }}
                  />
                ) : null
              }
            />
          )
        }
      />

      <PickerSheet
        visible={switcherOpen}
        title="Vyberte obec"
        subtitle="Obce, které používají Lonvitu. Vyberte, jejíž akce chcete procházet."
        options={[
          {
            id: ALL,
            label: 'Všechny obce',
            description: 'Akce z celé České republiky na jednom místě.',
          },
          ...municipalities.map((row) => ({ id: row.id, label: row.name })),
        ]}
        selectedId={viewing}
        onSelect={switchMunicipality}
        onClose={() => setSwitcherOpen(false)}
        searchPlaceholder="Hledat obec…"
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
  small,
}: {
  label: string
  active: boolean
  onPress: () => void
  icon?: keyof typeof Ionicons.glyphMap
  loading?: boolean
  small?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.chip, small && styles.chipSmall, active && styles.chipActive]}
    >
      {loading ? (
        <Ionicons name="ellipsis-horizontal" size={15} color={colors.purpleDark} />
      ) : icon ? (
        <Ionicons name={icon} size={15} color={active ? colors.purpleDark : colors.inkMuted} />
      ) : null}
      <Text style={[styles.chipText, small && styles.chipTextSmall, active && styles.chipTextActive]}>
        {label}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
  header: { paddingTop: spacing.sm, gap: spacing.lg },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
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
  signIn: {
    minHeight: 40,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.purplePale,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signInText: { fontSize: fontSize.sm, fontWeight: '700', color: colors.purpleDark },
  greeting: { gap: 4 },
  hello: {
    fontSize: fontSize.xxl,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: -0.8,
  },
  subtitle: { fontSize: fontSize.md, color: colors.inkMuted },
  municipalityButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    alignSelf: 'flex-start',
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    maxWidth: '100%',
  },
  municipalityText: {
    fontSize: fontSize.sm,
    fontWeight: '700',
    color: colors.ink,
    flexShrink: 1,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    minHeight: 50,
  },
  searchInput: { flex: 1, fontSize: fontSize.md, color: colors.ink, paddingVertical: spacing.sm },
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
  chipSmall: { paddingHorizontal: spacing.md, paddingVertical: 6 },
  chipActive: { backgroundColor: colors.purplePale, borderColor: colors.purpleLight },
  chipText: { fontSize: fontSize.sm, fontWeight: '600', color: colors.inkMuted },
  chipTextSmall: { fontSize: fontSize.xs },
  chipTextActive: { color: colors.purpleDark },
  recommended: { gap: spacing.md },
  recommendedRow: { gap: spacing.md, paddingRight: spacing.lg },
  recommendedCard: { width: 280 },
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
