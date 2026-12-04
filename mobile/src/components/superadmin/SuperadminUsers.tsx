import { Ionicons } from '@expo/vector-icons'
import { useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'

import { Button } from '@/components/Button'
import { Chip } from '@/components/Chip'
import { EmptyState } from '@/components/EmptyState'
import { UserFormModal } from '@/components/superadmin/UserFormModal'
import type { SuperAdminMunicipality, SuperAdminUser } from '@/lib/superadmin'
import { colors, fontSize, radius, spacing } from '@/theme'

const PAGE_SIZE = 50

const ROLE_LABELS: Record<string, string> = {
  municipality_admin: 'Admin obce',
  organizer: 'Organizátor',
  prescriber: 'Prescriber',
}

/** Everyone with an account — searched by name, e-mail or obec. Tapping a person edits their
 * profile and their roles; their account can be anonymized here too. */
export function SuperadminUsers({
  users,
  municipalities,
  onChanged,
}: {
  users: SuperAdminUser[]
  municipalities: SuperAdminMunicipality[]
  onChanged: () => void
}) {
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return users
    return users.filter(
      (user) =>
        (user.full_name ?? '').toLowerCase().includes(needle) ||
        user.email.toLowerCase().includes(needle) ||
        (user.home_municipality_name ?? '').toLowerCase().includes(needle),
    )
  }, [users, query])

  const shown = filtered.slice(0, visibleCount)
  const editing = users.find((user) => user.id === editingId) ?? null

  return (
    <View style={styles.wrap}>
      <View style={styles.topRow}>
        <Text style={styles.count}>
          {users.length === 1 ? '1 účet' : `${users.length} účtů`}
        </Text>
        <Button
          label="Nový uživatel"
          icon="person-add-outline"
          variant="secondary"
          size="sm"
          onPress={() => setCreating(true)}
        />
      </View>

      <View style={styles.searchRow}>
        <Ionicons name="search-outline" size={18} color={colors.inkMuted} />
        <TextInput
          value={query}
          onChangeText={(value) => {
            setQuery(value)
            setVisibleCount(PAGE_SIZE)
          }}
          placeholder="Hledat jméno, e-mail nebo obec…"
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
          title={query ? 'Nikdo takový tu není' : 'Zatím žádné účty'}
          message={query ? 'Zkuste jiné jméno, e-mail nebo obec.' : 'Vytvořte první účet tlačítkem výše.'}
        />
      ) : (
        <View style={styles.list}>
          {shown.map((user) => (
            <Pressable
              key={user.id}
              accessibilityRole="button"
              onPress={() => setEditingId(user.id)}
              style={styles.card}
            >
              <View style={styles.cardTop}>
                <View style={styles.avatar}>
                  <Text style={styles.avatarInitial}>
                    {(user.full_name ?? user.email).slice(0, 1).toUpperCase()}
                  </Text>
                </View>
                <View style={styles.cardText}>
                  <Text style={styles.name} numberOfLines={1}>
                    {user.full_name ?? user.email}
                  </Text>
                  <Text style={styles.email} numberOfLines={1}>
                    {user.email}
                  </Text>
                  <Text style={styles.meta}>
                    {user.home_municipality_name
                      ? `Obec ${user.home_municipality_name}`
                      : 'Bez obce'}
                    {user.community_roles.length > 0
                      ? ` · ${user.community_roles.length} role`
                      : ''}
                  </Text>
                </View>
                {user.platform_role === 'admin' ? (
                  <Chip label="Superadmin" tone="purple" />
                ) : (
                  <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
                )}
              </View>
              {user.community_roles.length > 0 ? (
                <View style={styles.roles}>
                  {user.community_roles.map((role) => (
                    <Chip
                      key={role.id}
                      label={`${ROLE_LABELS[role.role] ?? role.role} · ${role.municipality_name}`}
                      tone="neutral"
                    />
                  ))}
                </View>
              ) : null}
            </Pressable>
          ))}
        </View>
      )}

      {filtered.length > shown.length ? (
        <Button
          label={`Zobrazit další (${filtered.length - shown.length})`}
          variant="ghost"
          size="sm"
          onPress={() => setVisibleCount((count) => count + PAGE_SIZE)}
        />
      ) : null}

      <UserFormModal
        user={null}
        municipalities={municipalities}
        visible={creating}
        onClose={() => setCreating(false)}
        onSaved={onChanged}
      />
      <UserFormModal
        user={editing}
        municipalities={municipalities}
        visible={editing !== null}
        onClose={() => setEditingId(null)}
        onSaved={onChanged}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.md },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  count: { flex: 1, fontSize: fontSize.sm, fontWeight: '700', color: colors.inkMuted },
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
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.purplePale,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: { fontSize: fontSize.md, fontWeight: '800', color: colors.purpleDark },
  cardText: { flex: 1, gap: 1 },
  name: { fontSize: fontSize.sm, fontWeight: '800', color: colors.ink },
  email: { fontSize: fontSize.xs, color: colors.inkMuted },
  meta: { fontSize: fontSize.xs, color: colors.inkFaint },
  roles: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
})
