import { Ionicons } from '@expo/vector-icons'
import { Image } from 'expo-image'
import { useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'

import { Chip } from '@/components/Chip'
import { EmptyState } from '@/components/EmptyState'
import { InvitePoolVolunteerModal } from '@/components/admin/InvitePoolVolunteerModal'
import { PoolInvitationsCard } from '@/components/admin/PoolInvitationsCard'
import { loadVolunteerPool, removeVolunteerFromPool, type VolunteerPoolRow } from '@/lib/admin'
import { formatDate } from '@/lib/format'
import { loadReference } from '@/lib/reference'
import { useAuth } from '@/providers/auth'
import { colors, fontSize, radius, spacing } from '@/theme'

const FOCUS_LABELS: Record<string, string> = {
  doprava: 'Pomoc s dopravou',
  akce: 'Pomoc na akcích',
  it: 'IT a technologie',
  kultura: 'Kultura a vzdělávání',
  sport: 'Sport a pohyb',
  socialni: 'Sociální pomoc a doprovod',
  priroda: 'Příroda a údržba',
  jine: 'Jiné',
}

const focusLabel = (value: string) => FOCUS_LABELS[value] ?? value

const volunteersLabel = (count: number) =>
  count === 1 ? '1 dobrovolník' : count < 5 ? `${count} dobrovolníci` : `${count} dobrovolníků`

type Region = { id: string; name: string; municipalities: { id: string; name: string }[] }

/** The volunteer pool of the obec (and its mikroregion) — search finds people by name, obec,
 * focus or note; nobody is listed until searched for. Joining is only ever the volunteer's own, so
 * the obec can take someone off but never put them in. */
export function AdminVolunteers({
  municipalityId,
  municipalityName,
}: {
  municipalityId: string
  municipalityName: string
}) {
  const { user, isSuperAdmin } = useAuth()
  const viewerId = user?.id ?? null

  const [rows, setRows] = useState<VolunteerPoolRow[]>([])
  const [region, setRegion] = useState<Region | null>(null)
  const [onlyOwn, setOnlyOwn] = useState(false)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [inviting, setInviting] = useState<VolunteerPoolRow | null>(null)

  useEffect(() => {
    let active = true
    void loadVolunteerPool()
      .then((list) => active && setRows(list))
      .finally(() => active && setLoading(false))
    void loadReference()
      .then((reference) => {
        if (!active) return
        const found = reference.microregions.find((row) =>
          row.municipalities.some((id) => String(id) === municipalityId),
        )
        if (!found) {
          setRegion(null)
          return
        }
        const nameOf = new Map(
          reference.municipalities.map((municipality) => [municipality.id, municipality.name]),
        )
        setRegion({
          id: String(found.id),
          name: found.name,
          municipalities: found.municipalities
            .map((id) => ({ id: String(id), name: nameOf.get(String(id)) ?? '' }))
            .filter((municipality) => municipality.name),
        })
      })
      .catch(() => active && setRegion(null))
    return () => {
      active = false
    }
  }, [municipalityId])

  // Only an obec sharing with others has anything to narrow down.
  const shared = !isSuperAdmin && Boolean(region) && (region?.municipalities.length ?? 0) > 1

  const inScope = useMemo(() => {
    if (isSuperAdmin) return rows
    const ids =
      shared && !onlyOwn && region
        ? region.municipalities.map((municipality) => municipality.id)
        : [municipalityId]
    return rows.filter((row) => row.location && ids.includes(row.location.id))
  }, [rows, isSuperAdmin, shared, onlyOwn, region, municipalityId])

  const searching = query.trim().length > 0
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return []
    return inScope.filter(
      (row) =>
        row.full_name.toLowerCase().includes(needle) ||
        (row.location?.name ?? '').toLowerCase().includes(needle) ||
        (row.volunteer_focus ?? []).some((focus) => focusLabel(focus).toLowerCase().includes(needle)) ||
        (row.volunteer_note ?? '').toLowerCase().includes(needle),
    )
  }, [inScope, query])

  const scopeLabel = isSuperAdmin
    ? 'z celé Lonvity'
    : shared && !onlyOwn && region
      ? `z mikroregionu ${region.name}`
      : `z obce ${municipalityName}`

  const remove = (row: VolunteerPoolRow) => {
    Alert.alert(
      `Odebrat ${row.full_name} z poolu?`,
      'Pořadatelé ho pak nebudou moci oslovit a nevyřízené pozvánky se zruší. Dostane o tom oznámení. Zpátky do poolu se může přihlásit jen sám.',
      [
        { text: 'Ponechat', style: 'cancel' },
        {
          text: 'Odebrat z poolu',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusyId(row.id)
              try {
                await removeVolunteerFromPool(row.user_id)
                setRows((current) => current.filter((item) => item.id !== row.id))
              } catch (cause) {
                Alert.alert(
                  'Dobrovolníka se nepodařilo odebrat',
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

  return (
    <View style={styles.wrap}>
      {shared ? (
        <View style={styles.segments}>
          {[
            { own: false, label: 'Celý mikroregion' },
            { own: true, label: `Jen ${municipalityName}` },
          ].map((option) => {
            const active = onlyOwn === option.own
            return (
              <Text
                key={option.label}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setOnlyOwn(option.own)}
                style={[styles.segment, active && styles.segmentActive]}
                numberOfLines={1}
              >
                {option.label}
              </Text>
            )
          })}
        </View>
      ) : null}

      <View style={styles.searchRow}>
        <Ionicons name="search-outline" size={18} color={colors.inkMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Hledat jméno, obec, oblast, poznámku…"
          placeholderTextColor={colors.inkFaint}
          autoCapitalize="none"
          style={styles.searchInput}
        />
        {query.length > 0 ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Vymazat hledání" onPress={() => setQuery('')} hitSlop={8}>
            <Ionicons name="close-circle" size={18} color={colors.inkFaint} />
          </Pressable>
        ) : null}
      </View>

      {/* Nobody is listed until searched for — with a big pool a full list would swamp the screen. */}
      {!searching ? (
        <Text style={styles.hint}>
          Napište jméno, obec nebo oblast pomoci. Celý pool má {volunteersLabel(inScope.length)}{' '}
          {scopeLabel}.
        </Text>
      ) : filtered.length === 0 ? (
        <EmptyState
          title={loading ? 'Načítám pool…' : 'Nikdo takový v poolu není'}
          message={loading ? 'Chvíli prosím.' : 'Zkuste jiné jméno, obec nebo oblast pomoci.'}
        />
      ) : (
        filtered.map((row) => {
          const neighbor = shared && row.location && row.location.id !== municipalityId
          return (
            <View key={row.id} style={styles.card}>
              <View style={styles.cardTop}>
                {row.avatar_url ? (
                  <Image source={{ uri: row.avatar_url }} style={styles.avatar} contentFit="cover" />
                ) : (
                  <View style={[styles.avatar, styles.avatarFallback]}>
                    <Text style={styles.avatarInitial}>
                      {row.full_name.slice(0, 1).toUpperCase()}
                    </Text>
                  </View>
                )}

                <View style={styles.identity}>
                  <Text style={styles.name}>{row.full_name}</Text>
                  <Text style={styles.meta}>
                    {neighbor ? <Text style={styles.neighbor}>Ze sousední obce </Text> : null}
                    {row.location ? `Pomáhá v obci ${row.location.name}` : 'Zatím bez obce'}
                    {row.volunteer_since ? ` · od ${formatDate(row.volunteer_since)}` : ''}
                  </Text>
                  {row.rating ? (
                    <View style={styles.rating}>
                      <Ionicons name="star" size={13} color={colors.warning} />
                      <Text style={styles.ratingText}>
                        {row.rating.average.toLocaleString('cs-CZ', { maximumFractionDigits: 1 })}
                        {' · '}
                        {row.rating.count}×
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>

              {(row.volunteer_focus ?? []).length > 0 ? (
                <View style={styles.chips}>
                  {(row.volunteer_focus ?? []).map((focus) => (
                    <Chip key={focus} label={focusLabel(focus)} tone="purple" />
                  ))}
                </View>
              ) : null}

              {row.volunteer_note ? (
                <Text style={styles.note}>„{row.volunteer_note}“</Text>
              ) : null}

              {row.phone || row.email ? (
                <View style={styles.contacts}>
                  {row.phone ? (
                    <Pressable
                      accessibilityRole="link"
                      onPress={() => void Linking.openURL(`tel:${row.phone!.replace(/\s/g, '')}`)}
                      style={styles.contact}
                    >
                      <Ionicons name="call-outline" size={15} color={colors.purpleDark} />
                      <Text style={styles.contactText}>{row.phone}</Text>
                    </Pressable>
                  ) : null}
                  {row.email ? (
                    <Pressable
                      accessibilityRole="link"
                      onPress={() => void Linking.openURL(`mailto:${row.email}`)}
                      style={styles.contact}
                    >
                      <Ionicons name="mail-outline" size={15} color={colors.purpleDark} />
                      <Text style={styles.contactText}>{row.email}</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              <View style={styles.actions}>
                {row.user_id !== viewerId ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Pozvat ${row.full_name} na akci`}
                    onPress={() => setInviting(row)}
                    style={styles.actionButton}
                  >
                    <Ionicons name="paper-plane-outline" size={16} color={colors.purpleDark} />
                    <Text style={styles.actionText}>Pozvat na akci</Text>
                  </Pressable>
                ) : null}
                {row.can_remove ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Odebrat ${row.full_name} z poolu`}
                    disabled={busyId === row.id}
                    onPress={() => remove(row)}
                    style={[styles.actionButton, styles.removeButton]}
                  >
                    {busyId === row.id ? (
                      <ActivityIndicator size="small" color={colors.danger} />
                    ) : (
                      <Ionicons name="close-outline" size={16} color={colors.danger} />
                    )}
                    <Text style={styles.removeText}>Odebrat z poolu</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          )
        })
      )}

      <PoolInvitationsCard municipalityId={municipalityId} />

      <InvitePoolVolunteerModal
        volunteer={inviting ? { user_id: inviting.user_id, full_name: inviting.full_name } : null}
        onClose={() => setInviting(null)}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.md },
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
    paddingVertical: 7,
    borderRadius: radius.sm,
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: colors.inkMuted,
    overflow: 'hidden',
  },
  segmentActive: { backgroundColor: colors.surface, color: colors.ink },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    minHeight: 44,
  },
  searchInput: { flex: 1, fontSize: fontSize.sm, color: colors.ink, paddingVertical: 8 },
  hint: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.purplePale },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  avatarInitial: { fontSize: fontSize.md, fontWeight: '800', color: colors.purpleDark },
  identity: { flex: 1, gap: 3 },
  name: { fontSize: fontSize.sm, fontWeight: '800', color: colors.ink },
  meta: { fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 17 },
  neighbor: { color: colors.purpleDark, fontWeight: '700' },
  rating: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  ratingText: { fontSize: fontSize.xs, fontWeight: '700', color: colors.inkMuted },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  note: { fontSize: fontSize.sm, color: colors.ink, lineHeight: 20, fontStyle: 'italic' },
  contacts: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  contact: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  contactText: { fontSize: fontSize.sm, color: colors.purpleDark, fontWeight: '600' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    minHeight: 38,
    paddingHorizontal: spacing.md,
    borderRadius: radius.sm,
    backgroundColor: colors.purplePale,
  },
  actionText: { fontSize: fontSize.sm, fontWeight: '700', color: colors.purpleDark },
  removeButton: { backgroundColor: colors.dangerPale },
  removeText: { fontSize: fontSize.sm, fontWeight: '700', color: colors.danger },
})
