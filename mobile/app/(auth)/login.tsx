import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import {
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
import { Logo } from '@/components/Logo'
import { TextField } from '@/components/TextField'
import { ApiError } from '@/lib/api'
import { requestTurnstileToken } from '@/lib/turnstile'
import { useAuth } from '@/providers/auth'
import { colors, fontSize, radius, spacing } from '@/theme'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export default function LoginScreen() {
  const router = useRouter()
  const { signInWithPassword, signInWithPasskey, passkeysAvailable } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState<'password' | 'passkey' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    setError(null)
    if (!EMAIL_RE.test(email.trim())) {
      setError('Zadejte platný e-mail.')
      return
    }
    if (!password) {
      setError('Zadejte heslo.')
      return
    }

    setBusy('password')
    try {
      try {
        await signInWithPassword(email.trim(), password)
      } catch (cause) {
        // Payload's login asks for Turnstile after a few failed attempts from the same address.
        if (cause instanceof ApiError && cause.status === 428) {
          const token = await requestTurnstileToken('login')
          if (!token) {
            throw new Error(
              'Ověření proti robotům se nepodařilo. Zkuste to prosím znovu a dokončete ověření v prohlížeči.',
            )
          }
          await signInWithPassword(email.trim(), password, token)
        } else {
          throw cause
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Přihlášení se nepodařilo.')
    } finally {
      setBusy(null)
    }
  }

  const passkey = async () => {
    setError(null)
    setBusy('passkey')
    try {
      await signInWithPasskey()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Přihlášení obličejem se nepodařilo.')
    } finally {
      setBusy(null)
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
          <View style={styles.brand}>
            <Logo size={fontSize.display} />
            <Text style={styles.tagline}>Obec, která žije.</Text>
          </View>

          <View style={styles.heading}>
            <Text style={styles.title}>Vítejte zpět</Text>
            <Text style={styles.subtitle}>Přihlaste se a podívejte se, co se ve vaší obci děje.</Text>
          </View>

          <View style={styles.form}>
            <TextField
              label="E-mail"
              value={email}
              onChangeText={setEmail}
              placeholder="jmeno@email.cz"
              keyboardType="email-address"
              textContentType="username"
              autoComplete="email"
              returnKeyType="next"
            />
            <TextField
              label="Heslo"
              value={password}
              onChangeText={setPassword}
              placeholder="Vaše heslo"
              secure
              textContentType="password"
              autoComplete="current-password"
              returnKeyType="go"
              onSubmitEditing={() => void submit()}
            />

            {error ? (
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle-outline" size={18} color={colors.danger} />
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <Pressable
              accessibilityRole="link"
              onPress={() => router.push('/(auth)/forgot-password')}
              hitSlop={8}
              style={styles.forgot}
            >
              <Text style={styles.forgotText}>Zapomněli jste heslo?</Text>
            </Pressable>

            <Button
              label="Přihlásit se"
              onPress={() => void submit()}
              loading={busy === 'password'}
              disabled={busy !== null}
            />

            {passkeysAvailable ? (
              <Button
                label="Přihlásit se obličejem"
                icon="scan-outline"
                variant="secondary"
                onPress={() => void passkey()}
                loading={busy === 'passkey'}
                disabled={busy !== null}
              />
            ) : null}
          </View>

          <View style={styles.footer}>
            <Text style={styles.footerText}>Ještě nemáte účet?</Text>
            <Pressable
              accessibilityRole="link"
              onPress={() => router.push('/(auth)/register')}
              hitSlop={8}
            >
              <Text style={styles.footerLink}>Zaregistrujte se</Text>
            </Pressable>
          </View>

          <Pressable
            accessibilityRole="link"
            onPress={() => router.replace('/(tabs)')}
            hitSlop={8}
          >
            <Text style={styles.browseLink}>Procházet akce bez přihlášení</Text>
          </Pressable>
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
    gap: spacing.xxl,
    justifyContent: 'center',
  },
  brand: { gap: spacing.xs },
  tagline: {
    fontSize: fontSize.sm,
    color: colors.inkMuted,
    letterSpacing: 0.2,
  },
  heading: { gap: spacing.sm },
  title: {
    fontSize: fontSize.display,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: -1,
  },
  subtitle: {
    fontSize: fontSize.md,
    lineHeight: 23,
    color: colors.inkMuted,
    maxWidth: 320,
  },
  form: { gap: spacing.lg },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.dangerPale,
    borderRadius: radius.sm,
    padding: spacing.md,
  },
  errorText: {
    flex: 1,
    fontSize: fontSize.sm,
    color: colors.danger,
    lineHeight: 20,
  },
  forgot: { alignSelf: 'flex-end', marginTop: -spacing.sm },
  forgotText: { fontSize: fontSize.sm, fontWeight: '600', color: colors.purpleDark },
  footer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  footerText: { fontSize: fontSize.sm, color: colors.inkMuted },
  footerLink: { fontSize: fontSize.sm, fontWeight: '700', color: colors.purpleDark },
  browseLink: {
    fontSize: fontSize.sm,
    fontWeight: '600',
    color: colors.inkMuted,
    textAlign: 'center',
  },
})
