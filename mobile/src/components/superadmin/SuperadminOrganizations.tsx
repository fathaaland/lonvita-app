import { Ionicons } from '@expo/vector-icons'
import { useMemo, useState } from 'react'
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'

import { Button } from '@/components/Button'
import { Chip } from '@/components/Chip'
import { EmptyState } from '@/components/EmptyState'
import { PickerSheet } from '@/components/PickerSheet'
import {
  ORGANIZATION_TYPES,
  createSuperAdminOrganization,
  deleteSuperAdminOrganization,
  organizationTypeLabel,
  updateSuperAdminOrganization,
  type AnyOrganizationType,
  type OrganizationType,
  type SuperAdminMunicipality,
  type SuperAdminOrganization,
  type SuperAdminUser,
} from '@/lib/superadmin'
import { colors, fontSize, radius, spacing } from '@/theme'

const ALL_MUNICIPALITIES = '__all__'

const isMunicipalityOrganization = (organization: SuperAdminOrganization) =>
  organization.type === 'municipality'

/** Every obec's organizations. The owner and obec are fixed at creation — creating one makes its
 * owner an organizer there, deleting it ends that. The obec's own organization only gets renamed. */
export function SuperadminOrganizations({
  organizations,
  municipalities,
  users,
  onChanged,
}: {
  organizations: SuperAdminOrganization[]
  municipalities: SuperAdminMunicipality[]
  users: SuperAdminUser[]
  onChanged: () => void
}) {
  const [filterMuniId, setFilterMuniId] = useState(ALL_MUNICIPALITIES)
  const [query, setQuery] = useState('')
  const [filterOpen, setFilterOpen] = useState(false)

  const [newMuniId, setNewMuniId] = useState<string | null>(null)
  const [newOwnerId, setNewOwnerId] = useState<string | null>(null)
  const [newName, setNewName] = useState('')
  const [newType, setNewType] = useState<OrganizationType>('business')
  const [muniPickerOpen, setMuniPickerOpen] = useState(false)
  const [ownerPickerOpen, setOwnerPickerOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [editing, setEditing] = useState<SuperAdminOrganization | null>(null)
  const [editName, setEditName] = useState('')
  const [editType, setEditType] = useState<OrganizationType>('individual')
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const userById = useMemo(() => new Map(users.map((user) => [user.id, user])), [users])
  const muniNameById = useMemo(
    () => new Map(municipalities.map((municipality) => [municipality.id, municipality.name])),
    [municipalities],
  )

  const ownerLabel = (ownerId: string | null) => {
    if (ownerId === null) return 'Obec'
    const owner = userById.get(ownerId)
    return owner ? (owner.full_name ?? owner.email) : 'Neznámý uživatel'
  }

  const ownerCandidates = useMemo(() => {
    if (!newMuniId) return []
    return users.filter(
      (user) =>
        (user.home_municipality_id === newMuniId ||
          user.community_roles.some((role) => role.municipality_id === newMuniId)) &&
        !organizations.some(
          (organization) =>
            organization.owner_id === user.id &&
            organization.municipality_id === newMuniId,
        ) &&
        !user.community_roles.some(
          (role) => role.role === 'municipality_admin' && role.municipality_id === newMuniId,
        ),
    )
  }, [newMuniId, organizations, users])

  const needle = query.trim().toLocaleLowerCase('cs')
  const visible = organizations.filter(
    (organization) =>
      (filterMuniId === ALL_MUNICIPALITIES ||
        organization.municipality_id === filterMuniId) &&
      (!needle ||
        organization.name.toLocaleLowerCase('cs').includes(needle) ||
        ownerLabel(organization.owner_id).toLocaleLowerCase('cs').includes(needle)),
  )

  const selectedMuni = municipalities.find((municipality) => municipality.id === newMuniId)
  const selectedOwner = ownerCandidates.find((user) => user.id === newOwnerId)

  const create = async () => {
    if (!newMuniId || !newOwnerId) {
      setError('Vyberte obec a vlastníka.')
      return
    }
    if (newName.trim().length < 2) {
      setError('Název musí mít aspoň 2 znaky.')
      return
    }
    setCreating(true)
    setError(null)
    try {
      await createSuperAdminOrganization({
        name: newName,
        type: newType,
        ownerId: newOwnerId,
        municipalityId: newMuniId,
      })
      setNewOwnerId(null)
      setNewName('')
      setNewType('business')
      onChanged()
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Organizaci se nepodařilo vytvořit.',
      )
    } finally {
      setCreating(false)
    }
  }

  const startEdit = (organization: SuperAdminOrganization) => {
    setEditing(organization)
    setEditName(organization.name)
    if (!isMunicipalityOrganization(organization)) {
      setEditType(organization.type as OrganizationType)
    }
  }

  const save = async () => {
    if (!editing) return
    if (editName.trim().length < 2) {
      Alert.alert('Název je moc krátký', 'Název musí mít aspoň 2 znaky.')
      return
    }
    setSaving(true)
    try {
      await updateSuperAdminOrganization(
        editing.id,
        isMunicipalityOrganization(editing)
          ? { name: editName }
          : { name: editName, type: editType },
      )
      setEditing(null)
      onChanged()
    } catch (cause) {
      Alert.alert(
        'Organizaci se nepodařilo uložit',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setSaving(false)
    }
  }

  const remove = (organization: SuperAdminOrganization) => {
    Alert.alert(
      `Smazat organizaci „${organization.name}“?`,
      'Vlastník tím v obci přestane být pořadatelem (přijde o roli „Organizátor“) a organizace zmizí ze spolupořadatelů všech akcí. Akce, které sama pořádá, je potřeba nejdřív zrušit. Nejde to vrátit zpět.',
      [
        { text: 'Ponechat', style: 'cancel' },
        {
          text: 'Smazat',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setDeleting(true)
              try {
                await deleteSuperAdminOrganization(organization.id)
                setEditing(null)
                onChanged()
              } catch (cause) {
                Alert.alert(
                  'Organizaci se nepodařilo smazat',
                  cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
                )
              } finally {
                setDeleting(false)
              }
            })()
          },
        },
      ],
    )
  }

  const editingMuni = editing ? muniNameById.get(editing.municipality_id) : null

  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Nová organizace</Text>

        <Pressable
          accessibilityRole="button"
          onPress={() => setMuniPickerOpen(true)}
          style={styles.pickerRow}
        >
          <Ionicons name="business-outline" size={18} color={colors.inkMuted} />
          <Text style={[styles.pickerText, !selectedMuni && styles.placeholder]}>
            {selectedMuni?.name ?? 'Vyberte obec'}
          </Text>
          <Ionicons name="chevron-down" size={18} color={colors.inkFaint} />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          disabled={!newMuniId}
          onPress={() => setOwnerPickerOpen(true)}
          style={[styles.pickerRow, !newMuniId && styles.disabled]}
        >
          <Ionicons name="person-outline" size={18} color={colors.inkMuted} />
          <Text style={[styles.pickerText, !selectedOwner && styles.placeholder]}>
            {selectedOwner
              ? `${selectedOwner.full_name ?? selectedOwner.email} (${selectedOwner.email})`
              : 'Vyberte vlastníka'}
          </Text>
          <Ionicons name="chevron-down" size={18} color={colors.inkFaint} />
        </Pressable>

        <Text style={styles.label}>Typ</Text>
        <View style={styles.chips}>
          {ORGANIZATION_TYPES.map((option) => {
            const active = option.value === newType
            return (
              <Pressable
                key={option.value}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setNewType(option.value)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {option.label}
                </Text>
              </Pressable>
            )
          })}
        </View>

        <Text style={styles.label}>Název *</Text>
        <TextInput
          value={newName}
          onChangeText={setNewName}
          maxLength={120}
          placeholder="Např. Kavárna NMNM"
          placeholderTextColor={colors.inkFaint}
          style={styles.input}
        />

        <Text style={styles.hint}>
          Vlastník dostane v obci roli „Organizátor“, pokud ji ještě nemá. Vlastníka ani obec už
          potom změnit nejde.
        </Text>

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <Button
          label="Vytvořit organizaci"
          loading={creating}
          disabled={!newMuniId || !newOwnerId || !newName.trim()}
          onPress={() => void create()}
        />
      </View>

      <View style={styles.filters}>
        <Pressable
          accessibilityRole="button"
          onPress={() => setFilterOpen(true)}
          style={styles.pickerRow}
        >
          <Ionicons name="filter-outline" size={18} color={colors.inkMuted} />
          <Text style={styles.pickerText} numberOfLines={1}>
            {filterMuniId === ALL_MUNICIPALITIES
              ? 'Všechny obce'
              : (muniNameById.get(filterMuniId) ?? 'Obec')}
          </Text>
          <Ionicons name="chevron-down" size={18} color={colors.inkFaint} />
        </Pressable>
        <View style={styles.searchRow}>
          <Ionicons name="search-outline" size={18} color={colors.inkMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Hledat název nebo vlastníka…"
            placeholderTextColor={colors.inkFaint}
            autoCapitalize="none"
            style={styles.searchInput}
          />
        </View>
      </View>

      {visible.length === 0 ? (
        <EmptyState
          title="Žádné organizace"
          message={
            organizations.length === 0
              ? 'Zatím nikdo žádnou organizaci nezaložil.'
              : 'Zkuste jinou obec nebo hledaný výraz.'
          }
        />
      ) : (
        <View style={styles.list}>
          {visible.map((organization) => (
            <View key={organization.id} style={styles.orgCard}>
              <View style={styles.orgText}>
                <Text style={styles.orgName} numberOfLines={1}>
                  {organization.name}
                </Text>
                <Text style={styles.orgMeta} numberOfLines={1}>
                  {ownerLabel(organization.owner_id)} ·{' '}
                  {muniNameById.get(organization.municipality_id) ?? 'Neznámá obec'}
                </Text>
              </View>
              <Chip label={organizationTypeLabel(organization.type)} tone="neutral" />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Upravit organizaci"
                onPress={() => startEdit(organization)}
                hitSlop={6}
                style={styles.iconButton}
              >
                <Ionicons name="pencil-outline" size={18} color={colors.inkMuted} />
              </Pressable>
            </View>
          ))}
        </View>
      )}

      <PickerSheet
        visible={muniPickerOpen}
        title="Obec"
        options={municipalities.map((municipality) => ({
          id: municipality.id,
          label: municipality.name,
        }))}
        selectedId={newMuniId}
        onSelect={(id) => {
          setNewMuniId(id)
          setNewOwnerId(null)
          setMuniPickerOpen(false)
        }}
        onClose={() => setMuniPickerOpen(false)}
      />
      <PickerSheet
        visible={ownerPickerOpen}
        title="Vlastník"
        subtitle="Lidé z obce, kteří ještě organizaci nemají."
        options={ownerCandidates.map((user) => ({
          id: user.id,
          label: user.full_name ?? user.email,
          description: user.email,
        }))}
        selectedId={newOwnerId}
        onSelect={(id) => {
          setNewOwnerId(id)
          setOwnerPickerOpen(false)
        }}
        onClose={() => setOwnerPickerOpen(false)}
      />
      <PickerSheet
        visible={filterOpen}
        title="Filtr obce"
        options={[
          { id: ALL_MUNICIPALITIES, label: 'Všechny obce' },
          ...municipalities.map((municipality) => ({
            id: municipality.id,
            label: municipality.name,
          })),
        ]}
        selectedId={filterMuniId}
        onSelect={(id) => {
          setFilterMuniId(id)
          setFilterOpen(false)
        }}
        onClose={() => setFilterOpen(false)}
      />

      <Modal
        visible={editing !== null}
        transparent
        animationType="slide"
        onRequestClose={() => (saving || deleting ? undefined : setEditing(null))}
      >
        <View style={styles.overlay}>
          <ScrollView
            contentContainerStyle={styles.modalScroll}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>Upravit organizaci</Text>
              <Text style={styles.modalHint}>
                {editing && isMunicipalityOrganization(editing)
                  ? `Organizace obce ${editingMuni ?? ''} — pod ní obec pořádá své akce. Změnit jde jen název.`
                  : editing
                    ? `${ownerLabel(editing.owner_id)} · ${editingMuni ?? 'Neznámá obec'} — vlastníka ani obec měnit nejde.`
                    : ''}
              </Text>

              {editing && !isMunicipalityOrganization(editing) ? (
                <>
                  <Text style={styles.label}>Typ</Text>
                  <View style={styles.chips}>
                    {ORGANIZATION_TYPES.map((option) => {
                      const active = option.value === editType
                      return (
                        <Pressable
                          key={option.value}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          onPress={() => setEditType(option.value)}
                          style={[styles.chip, active && styles.chipActive]}
                        >
                          <Text
                            style={[styles.chipText, active && styles.chipTextActive]}
                          >
                            {option.label}
                          </Text>
                        </Pressable>
                      )
                    })}
                  </View>
                </>
              ) : null}

              <Text style={styles.label}>Název *</Text>
              <TextInput
                value={editName}
                onChangeText={setEditName}
                maxLength={120}
                style={styles.input}
              />

              <View style={styles.modalActions}>
                {editing && !isMunicipalityOrganization(editing) ? (
                  <Button
                    label="Smazat"
                    variant="danger"
                    size="sm"
                    loading={deleting}
                    onPress={() => remove(editing)}
                    style={styles.flexButton}
                  />
                ) : null}
                <Button
                  label="Zrušit"
                  variant="ghost"
                  size="sm"
                  disabled={saving || deleting}
                  onPress={() => setEditing(null)}
                  style={styles.flexButton}
                />
                <Button
                  label={saving ? 'Ukládám…' : 'Uložit'}
                  size="sm"
                  loading={saving}
                  onPress={() => void save()}
                  style={styles.flexButton}
                />
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.md },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  cardTitle: { fontSize: fontSize.md, fontWeight: '800', color: colors.ink },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
  },
  pickerText: { flex: 1, fontSize: fontSize.sm, color: colors.ink },
  placeholder: { color: colors.inkFaint },
  disabled: { opacity: 0.5 },
  label: { fontSize: fontSize.sm, fontWeight: '700', color: colors.inkMuted, marginTop: spacing.xs },
  input: {
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: fontSize.sm,
    color: colors.ink,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  chip: {
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
  },
  chipActive: { backgroundColor: colors.purple, borderColor: colors.purple },
  chipText: { fontSize: fontSize.xs, fontWeight: '700', color: colors.ink },
  chipTextActive: { color: '#FFFFFF' },
  hint: { fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 17 },
  error: { fontSize: fontSize.sm, color: colors.danger },
  filters: { gap: spacing.sm },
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
  orgCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  orgText: { flex: 1, gap: 2 },
  orgName: { fontSize: fontSize.sm, fontWeight: '800', color: colors.ink },
  orgMeta: { fontSize: fontSize.xs, color: colors.inkMuted },
  iconButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center' },
  modalScroll: { padding: spacing.md, justifyContent: 'center', flexGrow: 1 },
  modalCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  modalTitle: { fontSize: fontSize.lg, fontWeight: '800', color: colors.ink },
  modalHint: { fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 17 },
  modalActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  flexButton: { flex: 1 },
})
