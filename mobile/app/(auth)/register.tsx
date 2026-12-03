import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Button } from '@/components/Button'
import { TextField } from '@/components/TextField'
import { api, ApiError } from '@/lib/api'
import { isTurnstileEnabled, requestTurnstileToken } from '@/lib/turnstile'
import { useAuth } from '@/providers/auth'
import { colors, fontSize, radius, spacing } from '@/theme'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

type Municipality = { id: string; name: string }

function CheckRow({
  checked,
  onToggle,
  children,
}: {
  checked: boolean
  onToggle: () => void
  children: React.ReactNode
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      onPress={onToggle}
      style={styles.checkRow}
    >
      <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
        {checked ? <Ionicons name="checkmark" size={16} color="#FFFFFF" /> : null}
      </View>
      <View style={styles.checkLabel}>{children}</View>
    </Pressable>
  )
}

export default function RegisterScreen() {
  const router = useRouter()
  const { register } = useAuth()

  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [municipality, setMunicipality] = useState<Municipality | null>(null)
  const [noMunicipality, setNoMunicipality] = useState(false)
  const [municipalities, setMunicipalities] = useState<Municipality[]>([])
  const [pickerOpen, setPickerOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [consent, setConsent] = useState(false)
  const [age, setAge] = useState(false)
  const [marketing, setMarketing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [turnstileEnabled, setTurnstileEnabled] = useState(false)

  useEffect(() => {
    api
      .get<{ docs: { id: number; name: string }[] }>('/municipalities?limit=200&sort=name&depth=0')
      .then((result) =>
        setMunicipalities(result.docs.map((row) => ({ id: String(row.id), name: row.name }))),
      )
      .catch(() => undefined)
    void isTurnstileEnabled().then(setTurnstileEnabled)
  }, [])

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (!needle) return municipalities
    return municipalities.filter((row) => row.name.toLowerCase().includes(needle))
  }, [municipalities, search])

  const submit = async () => {
    setError(null)
    if (fullName.trim().length < 2) return setError('Zadejte celé jméno.')
    if (!EMAIL_RE.test(email.trim())) return setError('Zadejte platný e-mail.')
    if (password.length < 8) return setError('Heslo musí mít alespoň 8 znaků.')
    if (!noMunicipality && !municipality) {
      return setError('Vyberte svou obec, nebo zvolte „Moje obec tu není“.')
    }
    if (!consent) return setError('Musíte souhlasit s podmínkami používání.')
    if (!age) return setError('Účet si může založit jen osoba, které je alespoň 15 let.')

    setBusy(true)
    try {
      const input = {
        email,
        password,
        fullName,
        municipalityId: noMunicipality ? null : (municipality?.id ?? null),
        marketingConsent: marketing,
      }

      let turnstileToken: string | undefined
      if (turnstileEnabled) {
        turnstileToken = (await requestTurnstileToken('register')) ?? undefined
        if (!turnstileToken) {
          setError(
            'Ověření proti robotům se nepodařilo. Zkuste to prosím znovu a dokončete ověření v prohlížeči.',
          )
          return
        }
      }

      try {
        await register({ ...input, turnstileToken })
      } catch (cause) {
        // Turnstile could have been switched on after the probe, or the first token expired.
        if (cause instanceof ApiError && cause.status === 428) {
          turnstileToken = (await requestTurnstileToken('register')) ?? undefined
          if (!turnstileToken) {
            throw new Error(
              'Ověření proti robotům se nepodařilo. Zkuste to prosím znovu a dokončete ověření v prohlížeči.',
            )
          }
          await register({ ...input, turnstileToken })
        } else {
          throw cause
        }
      }

      Alert.alert(
        'Účet vytvořen',
        'Přihlaste se a ověřte e-mail šestimístným kódem. Když nedorazí, pošlete si nový.',
        [{ text: 'Přihlásit se', onPress: () => router.replace('/(auth)/login') }],
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Registrace se nezdařila.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Zpět na přihlášení"
            onPress={() => router.back()}
            style={styles.back}
            hitSlop={10}
          >
            <Ionicons name="arrow-back" size={22} color={colors.ink} />
          </Pressable>

          <View style={styles.heading}>
            <Text style={styles.title}>Vytvořte si účet</Text>
            <Text style={styles.subtitle}>
              Přidejte se k lidem, kteří v obci pořádají a navštěvují akce.
            </Text>
          </View>

          <View style={styles.form}>
            <TextField
              label="Celé jméno"
              value={fullName}
              onChangeText={setFullName}
              placeholder="Jana Nováková"
              autoCapitalize="words"
              textContentType="name"
              autoComplete="name"
            />
            <TextField
              label="E-mail"
              value={email}
              onChangeText={setEmail}
              placeholder="jmeno@email.cz"
              keyboardType="email-address"
              textContentType="username"
              autoComplete="email"
            />
            <TextField
              label="Heslo"
              value={password}
              onChangeText={setPassword}
              placeholder="Alespoň 8 znaků"
              secure
              textContentType="newPassword"
              autoComplete="new-password"
              hint="Heslo musí mít alespoň 8 znaků."
            />

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Vaše obec</Text>
              <Pressable
                accessibilityRole="button"
                disabled={noMunicipality}
                onPress={() => setPickerOpen(true)}
                style={[styles.picker, noMunicipality && styles.pickerDisabled]}
              >
                <Ionicons name="location-outline" size={19} color={colors.inkMuted} />
                <Text style={[styles.pickerText, !municipality && styles.pickerPlaceholder]}>
                  {municipality?.name ?? 'Vyberte obec'}
                </Text>
                <Ionicons name="chevron-down" size={18} color={colors.inkMuted} />
              </Pressable>
            </View>

            <CheckRow
              checked={noMunicipality}
              onToggle={() => {
                setNoMunicipality((value) => !value)
                if (!noMunicipality) setMunicipality(null)
              }}
            >
              <Text style={styles.checkText}>Moje obec tu není</Text>
              <Text style={styles.checkHint}>
                Uvidíte akce ze všech obcí. Obec můžete přidat později.
              </Text>
            </CheckRow>

            <CheckRow checked={consent} onToggle={() => setConsent((value) => !value)}>
              <Text style={styles.checkText}>
                Souhlasím s podmínkami používání a zpracováním osobních údajů.
              </Text>
            </CheckRow>

            <CheckRow checked={age} onToggle={() => setAge((value) => !value)}>
              <Text style={styles.checkText}>Je mi alespoň 15 let.</Text>
            </CheckRow>

            <CheckRow checked={marketing} onToggle={() => setMarketing((value) => !value)}>
              <Text style={styles.checkText}>Chci dostávat novinky e-mailem (nepovinné).</Text>
            </CheckRow>

            {error ? (
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle-outline" size={18} color={colors.danger} />
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <Button
              label="Vytvořit účet"
              onPress={() => void submit()}
              loading={busy}
              disabled={busy}
            />

            <Pressable onPress={() => router.replace('/(auth)/login')} hitSlop={8}>
              <Text style={styles.switchText}>
                Už máte účet? <Text style={styles.switchLink}>Přihlaste se</Text>
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal visible={pickerOpen} animationType="slide" onRequestClose={() => setPickerOpen(false)}>
        <SafeAreaView style={styles.modal} edges={['top', 'bottom', 'left', 'right']}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Vyberte obec</Text>
            <Pressable onPress={() => setPickerOpen(false)} hitSlop={10}>
              <Ionicons name="close" size={24} color={colors.ink} />
            </Pressable>
          </View>
          <View style={styles.searchRow}>
            <Ionicons name="search" size={18} color={colors.inkMuted} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Hledat obec…"
              placeholderTextColor={colors.inkFaint}
              style={styles.searchInput}
              autoCorrect={false}
            />
          </View>
          <FlatList
            data={filtered}
            keyExtractor={(item) => item.id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.list}
            ListEmptyComponent={
              <Text style={styles.empty}>Žádná obec nenalezena. Zvolte „Moje obec tu není“.</Text>
            }
            renderItem={({ item }) => (
              <Pressable
                onPress={() => {
                  setMunicipality(item)
                  setNoMunicipality(false)
                  setPickerOpen(false)
                  setSearch('')
                }}
                style={styles.option}
              >
                <Text style={styles.optionText}>{item.name}</Text>
                {municipality?.id === item.id ? (
                  <Ionicons name="checkmark" size={20} color={colors.purpleDark} />
                ) : null}
              </Pressable>
            )}
          />
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  content: {
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.xxl,
    gap: spacing.xl,
  },
  back: {
    marginTop: spacing.sm,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  heading: { gap: spacing.sm },
  title: {
    fontSize: fontSize.xxl,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: -0.8,
  },
  subtitle: {
    fontSize: fontSize.md,
    lineHeight: 23,
    color: colors.inkMuted,
  },
  form: { gap: spacing.lg },
  fieldGroup: { gap: spacing.sm },
  label: { fontSize: fontSize.sm, fontWeight: '600', color: colors.inkMuted },
  picker: {
    minHeight: 52,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  pickerDisabled: { opacity: 0.5 },
  pickerText: { flex: 1, fontSize: fontSize.md, color: colors.ink },
  pickerPlaceholder: { color: colors.inkFaint },
  checkRow: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  checkboxChecked: {
    backgroundColor: colors.purple,
    borderColor: colors.purple,
  },
  checkLabel: { flex: 1, gap: 2 },
  checkText: { fontSize: fontSize.sm, color: colors.ink, lineHeight: 20 },
  checkHint: { fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 17 },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.dangerPale,
    borderRadius: radius.sm,
    padding: spacing.md,
  },
  errorText: { flex: 1, fontSize: fontSize.sm, color: colors.danger, lineHeight: 20 },
  switchText: { fontSize: fontSize.sm, color: colors.inkMuted, textAlign: 'center' },
  switchLink: { color: colors.purpleDark, fontWeight: '700' },
  modal: { flex: 1, backgroundColor: colors.background },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.lg,
  },
  modalTitle: { fontSize: fontSize.xl, fontWeight: '800', color: colors.ink },
  searchRow: {
    marginHorizontal: spacing.lg,
    marginBottom: spacing.md,
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  searchInput: { flex: 1, fontSize: fontSize.md, color: colors.ink },
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
  option: {
    paddingVertical: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  optionText: { fontSize: fontSize.md, color: colors.ink },
  empty: { fontSize: fontSize.sm, color: colors.inkMuted, paddingVertical: spacing.xl },
})
