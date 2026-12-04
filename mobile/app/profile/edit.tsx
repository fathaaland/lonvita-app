import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Button } from '@/components/Button'
import { PickerSheet } from '@/components/PickerSheet'
import { TextField } from '@/components/TextField'
import { api, where } from '@/lib/api'
import {
  LOCKED_NOTIFICATION_CATEGORIES,
  visibleNotificationCategories,
} from '@/lib/notification-categories'
import { INVALID_PHONE_MESSAGE, isValidPhone } from '@/lib/phone'
import { loadCategories, loadMunicipalities } from '@/lib/reference'
import { useAuth } from '@/providers/auth'
import { colors, fontSize, radius, spacing } from '@/theme'
import type { CategoryRow, Gender, MunicipalityRow } from '@/types'

const GENDERS: { value: Gender; label: string }[] = [
  { value: 'zena', label: 'Žena' },
  { value: 'muz', label: 'Muž' },
  { value: 'jine', label: 'Jiné' },
  { value: 'neuvedeno', label: 'Neuvedeno' },
]

const CONSENT_VERSION = '1.0'
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** The latest date of birth that still makes the account holder 15 — the server's own limit. */
function latestBirthDate(): string {
  const now = new Date()
  const day = `${String(now.getDate()).padStart(2, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}`
  return `${now.getFullYear() - 15}-${day}`
}

export default function ProfileEditScreen() {
  const router = useRouter()
  const { user, profile, roles, refreshAccount } = useAuth()

  const [phone, setPhone] = useState('')
  const [dateOfBirth, setDateOfBirth] = useState('')
  const [gender, setGender] = useState<Gender>('neuvedeno')
  const [interests, setInterests] = useState<string[]>([])
  const [municipalityId, setMunicipalityId] = useState<string>('')
  const [notifyEmail, setNotifyEmail] = useState(true)
  const [notifySms, setNotifySms] = useState(false)
  const [muted, setMuted] = useState<string[]>([])
  const [marketing, setMarketing] = useState(false)
  const [initialMarketing, setInitialMarketing] = useState(false)

  const [municipalities, setMunicipalities] = useState<MunicipalityRow[]>([])
  const [categories, setCategories] = useState<CategoryRow[]>([])
  const [municipalityOpen, setMunicipalityOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!profile) return
    setPhone(profile.phone ?? '')
    setDateOfBirth(profile.date_of_birth?.slice(0, 10) ?? '')
    setGender(profile.gender ?? 'neuvedeno')
    setInterests(profile.interests)
    setMunicipalityId(profile.municipality_id ?? '')
    setNotifyEmail(profile.notify_email)
    setNotifySms(profile.notify_sms)
    setMuted(profile.email_muted)
  }, [profile])

  useEffect(() => {
    void Promise.all([
      loadMunicipalities().catch(() => []),
      loadCategories().catch(() => []),
    ]).then(([municipalityRows, categoryRows]) => {
      setMunicipalities(municipalityRows)
      setCategories(categoryRows)
    })
  }, [])

  const loadMarketing = useCallback(async () => {
    if (!user) return
    try {
      const result = await api.get<{ docs: { id: number; revokedAt?: string | null }[] }>(
        `/consents?${where({ user: user.id })}&where[type][equals]=marketing&sort=-createdAt&limit=1&depth=0`,
      )
      const latest = result.docs[0]
      const granted = Boolean(latest && !latest.revokedAt)
      setMarketing(granted)
      setInitialMarketing(granted)
    } catch {
      // Losing the marketing state must not block editing personal details.
    }
  }, [user])

  useEffect(() => {
    void loadMarketing()
  }, [loadMarketing])

  const setMarketingConsent = useCallback(
    async (enabled: boolean) => {
      if (!user) return
      if (enabled) {
        await api.post('/consents', {
          user: Number(user.id),
          type: 'marketing',
          version: CONSENT_VERSION,
          grantedAt: new Date().toISOString(),
        })
        return
      }
      const result = await api.get<{ docs: { id: number; revokedAt?: string | null }[] }>(
        `/consents?${where({ user: user.id })}&where[type][equals]=marketing&sort=-createdAt&limit=1&depth=0`,
      )
      const active = result.docs.find((row) => !row.revokedAt)
      if (active) {
        await api.patch(`/consents/${active.id}`, { revokedAt: new Date().toISOString() })
      }
    },
    [user],
  )

  const notificationCategories = useMemo(() => visibleNotificationCategories(roles), [roles])
  const lockedCategories = useMemo(
    () =>
      LOCKED_NOTIFICATION_CATEGORIES.filter(
        (category) => category.key !== 'obec_billing' || roles.some((role) => role === 'admin' || role === 'municipality_admin'),
      ),
    [roles],
  )

  const maxDob = latestBirthDate()
  const phoneValid = isValidPhone(phone)
  const dobValid = !dateOfBirth || (DATE_RE.test(dateOfBirth) && dateOfBirth <= maxDob)

  const toggleInterest = (id: string) =>
    setInterests((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    )

  const toggleCategory = (key: string) =>
    setMuted((current) =>
      current.includes(key) ? current.filter((value) => value !== key) : [...current, key],
    )

  const save = async () => {
    if (!profile) return
    if (!phoneValid) {
      setError(INVALID_PHONE_MESSAGE)
      return
    }
    if (!dobValid) {
      setError('Datum narození musí být platné a účet může mít osoba alespoň 15 let.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      await api.patch(`/profiles/${profile.id}`, {
        phone: phone.trim(),
        dateOfBirth: dateOfBirth || null,
        gender,
        interests: interests.map(Number),
        municipality: municipalityId ? Number(municipalityId) : null,
        notifyEmail,
        notifySms,
        emailMuted: muted,
      })
      if (marketing !== initialMarketing) {
        await setMarketingConsent(marketing)
        setInitialMarketing(marketing)
      }
      await refreshAccount()
      Alert.alert('Uloženo', 'Vaše údaje a nastavení notifikací jsou aktuální.', [
        { text: 'Hotovo', onPress: () => router.back() },
      ])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Údaje se nepodařilo uložit.')
    } finally {
      setSaving(false)
    }
  }

  const municipalityName =
    municipalities.find((row) => row.id === municipalityId)?.name ?? 'Bez obce'

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Zpět"
          onPress={() => router.back()}
          style={styles.back}
        >
          <Ionicons name="arrow-back" size={22} color={colors.ink} />
        </Pressable>
        <Text style={styles.topTitle}>Profil a notifikace</Text>
        <View style={styles.back} />
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Section title="Osobní údaje" icon="person-outline">
          <TextField
            label="Telefon"
            value={phone}
            onChangeText={setPhone}
            placeholder="+420 601 234 567"
            keyboardType="phone-pad"
            textContentType="telephoneNumber"
            hint="Telefon uvidí pořadatel akce, na kterou se přihlásíte."
            error={!phoneValid ? INVALID_PHONE_MESSAGE : null}
          />

          <TextField
            label="Datum narození"
            value={dateOfBirth}
            onChangeText={setDateOfBirth}
            placeholder="1990-05-20"
            keyboardType="numbers-and-punctuation"
            hint="Formát RRRR-MM-DD. Účet může mít osoba alespoň 15 let."
            error={!dobValid ? 'Zadejte platné datum narození.' : null}
          />

          <View style={styles.field}>
            <Text style={styles.label}>Pohlaví</Text>
            <View style={styles.optionGrid}>
              {GENDERS.map((option) => (
                <OptionButton
                  key={option.value}
                  label={option.label}
                  active={gender === option.value}
                  onPress={() => setGender(option.value)}
                />
              ))}
            </View>
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Vaše obec</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setMunicipalityOpen(true)}
              style={styles.select}
            >
              <Ionicons name="location-outline" size={18} color={colors.purpleDark} />
              <Text style={styles.selectText}>{municipalityName}</Text>
              <Ionicons name="chevron-down" size={16} color={colors.inkMuted} />
            </Pressable>
            <Text style={styles.hint}>
              Určuje, čí akce uvidíte jako první a kde můžete požádat o roli pořadatele.
            </Text>
          </View>

          {categories.length > 0 ? (
            <View style={styles.field}>
              <Text style={styles.label}>Co vás baví</Text>
              <View style={styles.optionGrid}>
                {categories.map((category) => (
                  <OptionButton
                    key={category.id}
                    label={category.name}
                    active={interests.includes(category.id)}
                    onPress={() => toggleInterest(category.id)}
                  />
                ))}
              </View>
              <Text style={styles.hint}>
                Podle zájmů vám domovská stránka doporučí akce, které vás nejvíc zajímají.
              </Text>
            </View>
          ) : null}
        </Section>

        <Section title="Notifikace" icon="notifications-outline">
          <ToggleRow
            label="E-mailem"
            description="Vypněte všechny e-maily, nebo si níže vyberte, co chcete dostávat."
            value={notifyEmail}
            onChange={setNotifyEmail}
          />

          {notifyEmail ? (
            <View style={styles.nested}>
              {notificationCategories.map((category) => (
                <ToggleRow
                  key={category.key}
                  label={category.label}
                  description={category.description}
                  value={!muted.includes(category.key)}
                  onChange={() => toggleCategory(category.key)}
                />
              ))}
              <Text style={styles.hint}>
                Vždy vám přijdou: {lockedCategories.map((category) => category.label.toLowerCase()).join(', ')}.
              </Text>
            </View>
          ) : null}

          <View style={styles.divider} />

          <ToggleRow
            label="SMS"
            description={
              phone
                ? 'Zrušení akce i na telefon. Neplatí pro akce pro 300 a více lidí.'
                : 'Nejdřív doplňte telefon v osobních údajích.'
            }
            value={notifySms}
            onChange={setNotifySms}
            disabled={!phone && !notifySms}
          />
        </Section>

        <Section title="Novinky a tipy" icon="mail-outline">
          <ToggleRow
            label="E-mailem dostávat novinky a tipy na akce"
            description="Doplňkové tipy navíc — nezávisle na notifikacích výše."
            value={marketing}
            onChange={setMarketing}
          />
        </Section>

        {error ? (
          <View style={styles.errorBox}>
            <Ionicons name="alert-circle-outline" size={18} color={colors.danger} />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        <Button
          label="Uložit změny"
          onPress={() => void save()}
          loading={saving}
          disabled={saving || !phoneValid || !dobValid}
        />
      </ScrollView>

      <PickerSheet
        visible={municipalityOpen}
        title="Vaše obec"
        subtitle="Vyberte obec, ve které bydlíte. Bez obce uvidíte akce ze všech obcí."
        options={[
          {
            id: 'none',
            label: 'Bez obce',
            description: 'Uvidíte akce ze všech obcí. Až se vaše obec přidá, vyberte ji tady.',
          },
          ...municipalities.map((row) => ({ id: row.id, label: row.name })),
        ]}
        selectedId={municipalityId || 'none'}
        onSelect={(id) => {
          setMunicipalityId(id === 'none' ? '' : id)
          setMunicipalityOpen(false)
        }}
        onClose={() => setMunicipalityOpen(false)}
        searchPlaceholder="Hledat obec…"
      />
    </SafeAreaView>
  )
}

function Section({
  title,
  icon,
  children,
}: {
  title: string
  icon: keyof typeof Ionicons.glyphMap
  children: React.ReactNode
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Ionicons name={icon} size={19} color={colors.purpleDark} />
        <Text style={styles.sectionTitle}>{title}</Text>
      </View>
      <View style={styles.sectionBody}>{children}</View>
    </View>
  )
}

function OptionButton({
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
      style={[styles.option, active && styles.optionActive]}
    >
      <Text style={[styles.optionText, active && styles.optionTextActive]}>{label}</Text>
      {active ? <Ionicons name="checkmark" size={15} color={colors.purpleDark} /> : null}
    </Pressable>
  )
}

function ToggleRow({
  label,
  description,
  value,
  onChange,
  disabled,
}: {
  label: string
  description?: string
  value: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
}) {
  return (
    <View style={[styles.toggleRow, disabled && styles.toggleDisabled]}>
      <View style={styles.toggleText}>
        <Text style={styles.toggleLabel}>{label}</Text>
        {description ? <Text style={styles.toggleDescription}>{description}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ false: colors.sand, true: colors.purpleLight }}
        thumbColor={value ? colors.purple : '#FFFFFF'}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  back: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTitle: { flex: 1, textAlign: 'center', fontSize: fontSize.lg, fontWeight: '800', color: colors.ink },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxxl,
    gap: spacing.xl,
  },
  section: { gap: spacing.sm },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sectionTitle: { fontSize: fontSize.lg, fontWeight: '800', color: colors.ink },
  sectionBody: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.lg,
  },
  field: { gap: spacing.sm },
  label: { fontSize: fontSize.sm, fontWeight: '600', color: colors.inkMuted },
  hint: { fontSize: fontSize.xs, color: colors.inkFaint, lineHeight: 17 },
  optionGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  option: {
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
  optionActive: { backgroundColor: colors.purplePale, borderColor: colors.purpleLight },
  optionText: { fontSize: fontSize.sm, fontWeight: '600', color: colors.inkMuted },
  optionTextActive: { color: colors.purpleDark },
  select: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
    minHeight: 52,
  },
  selectText: { flex: 1, fontSize: fontSize.md, color: colors.ink, fontWeight: '600' },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  toggleDisabled: { opacity: 0.55 },
  toggleText: { flex: 1, gap: 2 },
  toggleLabel: { fontSize: fontSize.md, fontWeight: '600', color: colors.ink },
  toggleDescription: { fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 18 },
  nested: {
    gap: spacing.lg,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  divider: { height: 1, backgroundColor: colors.border },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.dangerPale,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  errorText: { flex: 1, fontSize: fontSize.sm, color: colors.danger, lineHeight: 20 },
})
