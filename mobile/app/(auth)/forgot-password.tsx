import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Button } from '@/components/Button'
import { TextField } from '@/components/TextField'
import { api, ApiError } from '@/lib/api'
import { requestTurnstileToken } from '@/lib/turnstile'
import { colors, fontSize, radius, spacing } from '@/theme'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export default function ForgotPasswordScreen() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    setError(null)
    if (!EMAIL_RE.test(email.trim())) {
      setError('Zadejte platný e-mail.')
      return
    }

    setBusy(true)
    try {
      try {
        await api.post('/auth/forgot-password', { email: email.trim() }, { auth: false })
      } catch (cause) {
        // The endpoint asks for Turnstile after a few attempts from one address.
        if (cause instanceof ApiError && cause.status === 428) {
          const token = await requestTurnstileToken('login')
          if (!token) {
            throw new Error(
              'Ověření proti robotům se nepodařilo. Zkuste to prosím znovu a dokončete ověření v prohlížeči.',
            )
          }
          await api.post(
            '/auth/forgot-password',
            { email: email.trim(), turnstileToken: token },
            { auth: false },
          )
        } else {
          throw cause
        }
      }

      Alert.alert(
        'Zkontrolujte e-mail',
        `Pokud účet ${email.trim()} existuje, poslali jsme na něj odkaz pro obnovení hesla. Odkaz platí omezenou dobu.`,
        [{ text: 'Rozumím', onPress: () => router.back() }],
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Odkaz se nepodařilo odeslat.')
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
            accessibilityLabel="Zpět"
            onPress={() => router.back()}
            style={styles.back}
          >
            <Ionicons name="arrow-back" size={22} color={colors.ink} />
          </Pressable>

          <View style={styles.heading}>
            <Text style={styles.title}>Obnovit heslo</Text>
            <Text style={styles.subtitle}>
              Pošleme vám e-mail s odkazem, na kterém si nastavíte nové heslo. Odkaz platí omezenou
              dobu a dá se použít jednou.
            </Text>
          </View>

          <TextField
            label="E-mail"
            value={email}
            onChangeText={setEmail}
            placeholder="jmeno@email.cz"
            keyboardType="email-address"
            textContentType="username"
            autoComplete="email"
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
          />

          {error ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle-outline" size={18} color={colors.danger} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <Button label="Poslat odkaz" onPress={() => void submit()} loading={busy} disabled={busy} />

          <Text style={styles.note}>
            Víte, jaké heslo jste měli? Můžete se vrátit a přihlásit se.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  content: {
    flexGrow: 1,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xl,
    gap: spacing.xl,
    justifyContent: 'center',
  },
  back: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heading: { gap: spacing.sm },
  title: {
    fontSize: fontSize.display,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: -1,
  },
  subtitle: { fontSize: fontSize.md, lineHeight: 23, color: colors.inkMuted, maxWidth: 340 },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.dangerPale,
    borderRadius: radius.sm,
    padding: spacing.md,
  },
  errorText: { flex: 1, fontSize: fontSize.sm, color: colors.danger, lineHeight: 20 },
  note: { fontSize: fontSize.xs, color: colors.inkFaint, textAlign: 'center', lineHeight: 18 },
})
