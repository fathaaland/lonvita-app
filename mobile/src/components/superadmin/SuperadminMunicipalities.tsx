import { Ionicons } from '@expo/vector-icons'
import { useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'

import { Button } from '@/components/Button'
import { Chip } from '@/components/Chip'
import { EmptyState } from '@/components/EmptyState'
import { MunicipalityFormModal } from '@/components/superadmin/MunicipalityFormModal'
import type { SuperAdminMunicipality } from '@/lib/superadmin'
import { colors, fontSize, radius, spacing } from '@/theme'

/** Every obec on the platform, with the ones nobody administers called out — their requests wait
 * on the platform. Tapping one opens its name, description and map point. */
export function SuperadminMunicipalities({
  municipalities,
  onChanged,
}: {
  municipalities: SuperAdminMunicipality[]
  onChanged: () => void
}) {
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<SuperAdminMunicipality | null>(null)

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return municipalities
    return municipalities.filter(
      (municipality) =>
        municipality.name.toLowerCase().includes(needle) ||
        (municipality.description ?? '').toLowerCase().includes(needle),
    )
  }, [municipalities, query])

  const withoutAdmin = municipalities.filter((municipality) => !municipality.has_admin).length

  return (
    <View style={styles.wrap}>
      <View style={styles.summary}>
        <View style={styles.summaryItem}>
          <Text style={styles.summaryNumber}>{municipalities.length}</Text>
          <Text style={styles.summaryLabel}>obcí na platformě</Text>
        </View>
        <View style={styles.summaryItem}>
          <Text style={[styles.summaryNumber, withoutAdmin > 0 && styles.summaryWarning]}>
            {withoutAdmin}
          </Text>
          <Text style={styles.summaryLabel}>bez správce</Text>
        </View>
      </View>

      <Button
        label="Nová obec"
        icon="add-outline"
        variant="secondary"
        onPress={() => setCreating(true)}
      />

      <View style={styles.searchRow}>
        <Ionicons name="search-outline" size={18} color={colors.inkMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Hledat obec…"
          placeholderTextColor={colors.inkFaint}
          autoCapitalize="none"
          style={styles.searchInput}
        />
        {query ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Vymazat hledání"
            onPress={() => setQuery('')}
            hitSlop={8}
          >
            <Ionicons name="close-circle" size={18} color={colors.inkFaint} />
          </Pressable>
        ) : null}
      </View>

      {filtered.length === 0 ? (
        <EmptyState
          title={query ? 'Taková obec tu není' : 'Zatím žádné obce'}
          message={query ? 'Zkuste jinou část názvu.' : 'Vytvořte první obec tlačítkem výše.'}
        />
      ) : (
        <View style={styles.list}>
          {filtered.map((municipality) => (
            <Pressable
              key={municipality.id}
              accessibilityRole="button"
              onPress={() => setEditing(municipality)}
              style={styles.card}
            >
              <View style={styles.cardTop}>
                <View style={styles.iconCircle}>
                  <Ionicons name="business-outline" size={18} color={colors.purpleDark} />
                </View>
                <View style={styles.cardText}>
                  <Text style={styles.name}>{municipality.name}</Text>
                  {municipality.description ? (
                    <Text style={styles.description} numberOfLines={2}>
                      {municipality.description}
                    </Text>
                  ) : null}
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
              </View>
              <View style={styles.cardMeta}>
                <Chip
                  label={municipality.has_admin ? 'Má správce' : 'Bez správce'}
                  tone={municipality.has_admin ? 'success' : 'warning'}
                />
                {municipality.lat != null && municipality.lng != null ? (
                  <Text style={styles.coords}>
                    {municipality.lat.toFixed(4)}, {municipality.lng.toFixed(4)}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          ))}
        </View>
      )}

      <MunicipalityFormModal
        municipality={null}
        visible={creating}
        onClose={() => setCreating(false)}
        onSaved={onChanged}
      />
      <MunicipalityFormModal
        municipality={editing}
        visible={editing !== null}
        onClose={() => setEditing(null)}
        onSaved={onChanged}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.md },
  summary: { flexDirection: 'row', gap: spacing.md },
  summaryItem: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 2,
  },
  summaryNumber: { fontSize: fontSize.xl, fontWeight: '800', color: colors.ink },
  summaryWarning: { color: colors.warning },
  summaryLabel: { fontSize: fontSize.xs, color: colors.inkMuted },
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
  list: { gap: spacing.sm },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.purplePale,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardText: { flex: 1, gap: 2 },
  name: { fontSize: fontSize.md, fontWeight: '800', color: colors.ink },
  description: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 19 },
  cardMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  coords: { fontSize: fontSize.xs, color: colors.inkFaint },
})
