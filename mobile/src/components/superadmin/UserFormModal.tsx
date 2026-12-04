import { Ionicons } from '@expo/vector-icons'
import { useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native'

import { Button } from '@/components/Button'
import { Chip } from '@/components/Chip'
import { PickerSheet } from '@/components/PickerSheet'
import { loadCategories } from '@/lib/reference'
import {
  anonymizeSuperAdminUser,
  createSuperAdminUser,
  grantSuperAdminRole,
  revokeSuperAdminRole,
  setSuperAdminVolunteerAccess,
  updateSuperAdminUserProfile,
  type Gender,
  type SuperAdminMunicipality,
  type SuperAdminUser,
} from '@/lib/superadmin'
import { colors, fontSize, radius, spacing } from '@/theme'
import type { CategoryRow } from '@/types'

const GENDERS: { value: Gender; label: string }[] = [
  { value: 'zena', label: 'Žena' },
  { value: 'muz', label: 'Muž' },
  { value: 'jine', label: 'Jiné' },
  { value: 'neuvedeno', label: 'Neuvedeno' },
]

const ROLE_LABELS: Record<string, string> = {
  municipality_admin: 'Admin obce',
  organizer: 'Organizátor',
  prescriber: 'Prescriber',
}

/** Creating or editing one account from the superadmin Uživatelé tab: the profile the person
 * would fill in themselves, plus their roles in obce (web's separate Role tab, on one screen). */
export function UserFormModal({
  user,
  municipalities,
  visible,
  onClose,
  onSaved,
}: {
  /** null = a new account. */
  user: SuperAdminUser | null
  municipalities: SuperAdminMunicipality[]
  visible: boolean
  onClose: () => void
  onSaved: () => void
}) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [municipalityId, setMunicipalityId] = useState<string | null>(null)
  const [dateOfBirth, setDateOfBirth] = useState('')
  const [gender, setGender] = useState<Gender>('neuvedeno')
  const [phone, setPhone] = useState('')
  const [interestIds, setInterestIds] = useState<string[]>([])
  const [categories, setCategories] = useState<CategoryRow[]>([])
  const [pickerOpen, setPickerOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [roleMunicipalityId, setRoleMunicipalityId] = useState<string | null>(null)
  const [roleKind, setRoleKind] = useState<'organizer' | 'municipality_admin'>('organizer')
  const [rolePickerOpen, setRolePickerOpen] = useState(false)
  const [roleBusy, setRoleBusy] = useState<string | null>(null)

  useEffect(() => {
    if (!visible) return
    setEmail(user?.email ?? '')
    setPassword('')
    setFullName(user?.full_name ?? '')
    setMunicipalityId(user?.home_municipality_id ?? null)
    setDateOfBirth(user?.date_of_birth ?? '')
    setGender(user?.gender ?? 'neuvedeno')
    setPhone(user?.phone ?? '')
    setInterestIds(user?.interest_ids ?? [])
    setError(null)
    setRoleMunicipalityId(null)
    setRoleKind('organizer')
  }, [visible, user?.id])

  useEffect(() => {
    if (!visible) return
    let active = true
    void loadCategories()
      .then((loaded) => active && setCategories(loaded))
      .catch(() => active && setCategories([]))
    return () => {
      active = false
    }
  }, [visible])

  const toggleInterest = (id: string) => {
    setInterestIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    )
  }

  const save = async () => {
    if (!fullName.trim() || (!user && (!email.trim() || password.length < 8))) {
      setError('Vyplňte jméno a u nového účtu i e-mail a heslo alespoň 8 znaků.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const profile = {
        fullName,
        municipalityId,
        dateOfBirth: dateOfBirth.trim() || null,
        gender,
        phone: phone || null,
        interestIds,
      }
      if (user) {
        if (!user.profile_id) {
          throw new Error('Účet zatím nemá profil — nejde upravit.')
        }
        await updateSuperAdminUserProfile(user.profile_id, profile)
      } else {
        await createSuperAdminUser({ ...profile, email, password })
      }
      onSaved()
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Účet se nepodařilo uložit.')
    } finally {
      setSaving(false)
    }
  }

  const anonymize = () => {
    if (!user) return
    Alert.alert(
      `Smazat účet ${user.email}?`,
      'Účet se anonymizuje — jméno, e-mail i kontakt zmizí, ale obec a pořadatelé dál uvidí, že se někdo účastnil jejich akcí. Tuto akci nelze vrátit.',
      [
        { text: 'Ponechat', style: 'cancel' },
        {
          text: 'Smazat účet',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setDeleting(true)
              try {
                await anonymizeSuperAdminUser(user.id)
                onSaved()
                onClose()
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : 'Účet se nepodařilo smazat.')
              } finally {
                setDeleting(false)
              }
            })()
          },
        },
      ],
    )
  }

  const addRole = async () => {
    if (!user || !roleMunicipalityId) return
    setRoleBusy('add')
    try {
      await grantSuperAdminRole(user.id, roleMunicipalityId, roleKind)
      setRoleMunicipalityId(null)
      onSaved()
    } catch (cause) {
      Alert.alert(
        'Roli se nepodařilo přidat',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setRoleBusy(null)
    }
  }

  const removeRole = (roleId: string, label: string) => {
    Alert.alert(`Odebrat roli „${label}“?`, 'Osobě tím skončí práva, která role dává.', [
      { text: 'Ponechat', style: 'cancel' },
      {
        text: 'Odebrat roli',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setRoleBusy(roleId)
            try {
              await revokeSuperAdminRole(roleId)
              onSaved()
            } catch (cause) {
              Alert.alert(
                'Roli se nepodařilo odebrat',
                cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
              )
            } finally {
              setRoleBusy(null)
            }
          })()
        },
      },
    ])
  }

  const toggleVolunteerAccess = async (roleId: string, value: boolean) => {
    setRoleBusy(roleId)
    try {
      await setSuperAdminVolunteerAccess(roleId, value)
      onSaved()
    } catch (cause) {
      Alert.alert(
        'Přístup se nepodařilo změnit',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setRoleBusy(null)
    }
  }

  const selectedMunicipality = municipalities.find((m) => m.id === municipalityId)
  const selectedRoleMunicipality = municipalities.find((m) => m.id === roleMunicipalityId)
  const municipalityOptions = [
    { id: '', label: 'Bez obce' },
    ...municipalities.map((m) => ({ id: m.id, label: m.name })),
  ]

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.overlay}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.keyboard}
        >
          <View style={styles.card}>
            <View style={styles.header}>
              <Text style={styles.title} numberOfLines={1}>
                {user ? user.full_name || user.email : 'Nový uživatel'}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Zavřít"
                onPress={onClose}
                hitSlop={8}
              >
                <Ionicons name="close" size={22} color={colors.ink} />
              </Pressable>
            </View>

            <ScrollView
              contentContainerStyle={styles.body}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {user ? (
                <View style={styles.identity}>
                  <Text style={styles.identityEmail}>{user.email}</Text>
                  <Chip
                    label={user.platform_role === 'admin' ? 'Superadmin' : 'Účastník'}
                    tone={user.platform_role === 'admin' ? 'purple' : 'neutral'}
                  />
                </View>
              ) : (
                <>
                  <Text style={styles.label}>E-mail *</Text>
                  <TextInput
                    value={email}
                    onChangeText={setEmail}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="email-address"
                    placeholder="jmeno@email.cz"
                    placeholderTextColor={colors.inkFaint}
                    style={styles.input}
                  />
                  <Text style={styles.label}>Heslo *</Text>
                  <TextInput
                    value={password}
                    onChangeText={setPassword}
                    secureTextEntry
                    placeholder="Alespoň 8 znaků"
                    placeholderTextColor={colors.inkFaint}
                    style={styles.input}
                  />
                </>
              )}

              <Text style={styles.label}>Celé jméno *</Text>
              <TextInput
                value={fullName}
                onChangeText={setFullName}
                placeholder="Jméno a příjmení"
                placeholderTextColor={colors.inkFaint}
                style={styles.input}
              />

              <Text style={styles.label}>Obec</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => setPickerOpen(true)}
                style={styles.pickerRow}
              >
                <Ionicons name="location-outline" size={18} color={colors.inkMuted} />
                <Text style={[styles.pickerText, !selectedMunicipality && styles.pickerPlaceholder]}>
                  {selectedMunicipality?.name ?? 'Bez obce'}
                </Text>
                <Ionicons name="chevron-down" size={18} color={colors.inkFaint} />
              </Pressable>

              <Text style={styles.label}>Datum narození</Text>
              <TextInput
                value={dateOfBirth}
                onChangeText={setDateOfBirth}
                placeholder="RRRR-MM-DD"
                placeholderTextColor={colors.inkFaint}
                autoCapitalize="none"
                style={styles.input}
              />

              <Text style={styles.label}>Pohlaví</Text>
              <View style={styles.segments}>
                {GENDERS.map((option) => {
                  const active = option.value === gender
                  return (
                    <Text
                      key={option.value}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => setGender(option.value)}
                      style={[styles.segment, active && styles.segmentActive]}
                    >
                      {option.label}
                    </Text>
                  )
                })}
              </View>

              <Text style={styles.label}>Telefon</Text>
              <TextInput
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                placeholder="+420 777 123 456"
                placeholderTextColor={colors.inkFaint}
                style={styles.input}
              />

              <Text style={styles.label}>Zájmy</Text>
              <View style={styles.chips}>
                {categories.map((category) => {
                  const active = interestIds.includes(category.id)
                  return (
                    <Pressable
                      key={category.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => toggleInterest(category.id)}
                      style={[styles.interest, active && styles.interestActive]}
                    >
                      <Text style={[styles.interestText, active && styles.interestTextActive]}>
                        {category.name}
                      </Text>
                    </Pressable>
                  )
                })}
              </View>

              {user ? (
                <View style={styles.roles}>
                  <Text style={styles.sectionTitle}>Role v obcích</Text>
                  {user.community_roles.length === 0 ? (
                    <Text style={styles.hint}>Zatím žádná role — jen účastník.</Text>
                  ) : (
                    user.community_roles.map((role) => (
                      <View key={role.id} style={styles.roleRow}>
                        <View style={styles.roleText}>
                          <Text style={styles.roleName}>
                            {ROLE_LABELS[role.role] ?? role.role} · {role.municipality_name}
                          </Text>
                          {role.role === 'organizer' ? (
                            <View style={styles.volunteerRow}>
                              <Text style={styles.volunteerLabel}>Přístup k dobrovolníkům</Text>
                              <Switch
                                value={role.volunteer_access}
                                onValueChange={(value) =>
                                  void toggleVolunteerAccess(role.id, value)
                                }
                                disabled={roleBusy === role.id}
                                trackColor={{ false: colors.sand, true: colors.purpleLight }}
                                thumbColor={colors.surface}
                              />
                            </View>
                          ) : null}
                        </View>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Odebrat roli ${ROLE_LABELS[role.role] ?? role.role}`}
                          disabled={roleBusy === role.id}
                          onPress={() =>
                            removeRole(
                              role.id,
                              `${ROLE_LABELS[role.role] ?? role.role} v obci ${role.municipality_name}`,
                            )
                          }
                          hitSlop={6}
                          style={styles.roleRemove}
                        >
                          {roleBusy === role.id ? (
                            <ActivityIndicator size="small" color={colors.danger} />
                          ) : (
                            <Ionicons name="close" size={18} color={colors.danger} />
                          )}
                        </Pressable>
                      </View>
                    ))
                  )}

                  <Text style={styles.subLabel}>Přidat roli</Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setRolePickerOpen(true)}
                    style={styles.pickerRow}
                  >
                    <Ionicons name="location-outline" size={18} color={colors.inkMuted} />
                    <Text
                      style={[
                        styles.pickerText,
                        !selectedRoleMunicipality && styles.pickerPlaceholder,
                      ]}
                    >
                      {selectedRoleMunicipality?.name ?? 'Vyberte obec'}
                    </Text>
                    <Ionicons name="chevron-down" size={18} color={colors.inkFaint} />
                  </Pressable>
                  <View style={styles.segments}>
                    {[
                      { value: 'organizer' as const, label: 'Organizátor' },
                      { value: 'municipality_admin' as const, label: 'Admin obce' },
                    ].map((option) => {
                      const active = roleKind === option.value
                      return (
                        <Text
                          key={option.value}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          onPress={() => setRoleKind(option.value)}
                          style={[styles.segment, active && styles.segmentActive]}
                        >
                          {option.label}
                        </Text>
                      )
                    })}
                  </View>
                  <Button
                    label="Přidat roli"
                    size="sm"
                    variant="secondary"
                    loading={roleBusy === 'add'}
                    disabled={!roleMunicipalityId}
                    onPress={() => void addRole()}
                  />
                </View>
              ) : null}

              {error ? <Text style={styles.error}>{error}</Text> : null}
            </ScrollView>

            <View style={styles.actions}>
              {user ? (
                <Button
                  label="Smazat účet"
                  variant="danger"
                  size="sm"
                  loading={deleting}
                  onPress={anonymize}
                  style={styles.flexButton}
                />
              ) : null}
              <Button
                label={user ? 'Uložit' : 'Vytvořit účet'}
                size="sm"
                loading={saving}
                onPress={() => void save()}
                style={styles.flexButton}
              />
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>

      <PickerSheet
        visible={pickerOpen}
        title="Obec"
        options={municipalityOptions}
        selectedId={municipalityId ?? ''}
        onSelect={(id) => {
          setMunicipalityId(id || null)
          setPickerOpen(false)
        }}
        onClose={() => setPickerOpen(false)}
      />
      <PickerSheet
        visible={rolePickerOpen}
        title="Obec pro roli"
        options={municipalities.map((m) => ({ id: m.id, label: m.name }))}
        selectedId={roleMunicipalityId}
        onSelect={(id) => {
          setRoleMunicipalityId(id)
          setRolePickerOpen(false)
        }}
        onClose={() => setRolePickerOpen(false)}
      />
    </Modal>
  )
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: spacing.md },
  keyboard: { maxHeight: '92%' },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { flex: 1, fontSize: fontSize.lg, fontWeight: '800', color: colors.ink },
  body: { gap: spacing.xs, paddingBottom: spacing.sm },
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  identityEmail: { flex: 1, fontSize: fontSize.sm, color: colors.inkMuted },
  label: { fontSize: fontSize.sm, fontWeight: '700', color: colors.inkMuted, marginTop: spacing.xs },
  subLabel: { fontSize: fontSize.xs, fontWeight: '700', color: colors.inkMuted, marginTop: spacing.sm },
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
  pickerPlaceholder: { color: colors.inkFaint },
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
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  interest: {
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
  },
  interestActive: { backgroundColor: colors.purplePale },
  interestText: { fontSize: fontSize.xs, fontWeight: '700', color: colors.inkMuted },
  interestTextActive: { color: colors.purpleDark },
  roles: {
    marginTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceMuted,
    paddingTop: spacing.sm,
    gap: spacing.sm,
  },
  sectionTitle: { fontSize: fontSize.md, fontWeight: '800', color: colors.ink },
  hint: { fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 17 },
  roleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: spacing.sm,
  },
  roleText: { flex: 1, gap: 4 },
  roleName: { fontSize: fontSize.sm, fontWeight: '700', color: colors.ink },
  volunteerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  volunteerLabel: { flex: 1, fontSize: fontSize.xs, color: colors.inkMuted },
  roleRemove: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  error: { fontSize: fontSize.sm, color: colors.danger, marginTop: spacing.xs },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  flexButton: { flex: 1 },
})
