import { Ionicons } from '@expo/vector-icons'
import { useEffect, useRef, useState } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Button } from '@/components/Button'
import { TextField } from '@/components/TextField'
import { useAuth } from '@/providers/auth'
import { colors, fontSize, radius, spacing } from '@/theme'

export default function VerifyEmailScreen() {
  const { user, verifyEmailCode, resendEmailCode, signOut } = useAuth()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [resendIn, setResendIn] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    return () => {
      if (timer.current) clearInterval(timer.current)
    }
  }, [])

  const startCooldown = () => {
    setResendIn(60)
    if (timer.current) clearInterval(timer.current)
    timer.current = setInterval(() => {
      setResendIn((value) => {
        if (value <= 1) {
          if (timer.current) clearInterval(timer.current)
          return 0
        }
        return value - 1
      })
    }, 1000)
  }

  const verify = async () => {
    setError(null)
    setInfo(null)
    if (!/^\d{6}$/.test(code.trim())) {
      setError('Zadejte šestimístný kód z e-mailu.')
      return
    }
    setBusy(true)
    try {
      await verifyEmailCode(code.trim())
      // The root navigator moves on as soon as the account state says it's verified.
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Kód se nepodařilo ověřit.')
    } finally {
      setBusy(false)
    }
  }

  const resend = async () => {
    if (resendIn > 0) return
    setError(null)
    setInfo(null)
    try {
      await resendEmailCode()
      setInfo('Nový kód jsme poslali. Dorazí obvykle do minuty.')
      startCooldown()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Kód se nepodařilo poslat.')
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.iconWrap}>
            <Ionicons name="mail-unread-outline" size={30} color={colors.purpleDark} />
          </View>

          <View style={styles.heading}>
            <Text style={styles.title}>Ověřte si e-mail</Text>
            <Text style={styles.subtitle}>
              Poslali jsme šestimístný kód na <Text style={styles.email}>{user?.email}</Text>. Opište ho
              sem a účet bude hotový.
            </Text>
          </View>

          <TextField
            label="Ověřovací kód"
            value={code}
            onChangeText={(value) => setCode(value.replace(/\D/g, '').slice(0, 6))}
            placeholder="123456"
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            maxLength={6}
            style={styles.codeInput}
          />

          {error ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle-outline" size={18} color={colors.danger} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}
          {info ? (
            <View style={styles.infoBox}>
              <Ionicons name="checkmark-circle-outline" size={18} color={colors.success} />
              <Text style={styles.infoText}>{info}</Text>
            </View>
          ) : null}

          <Button label="Ověřit e-mail" onPress={() => void verify()} loading={busy} disabled={busy} />

          <View style={styles.actions}>
            <Pressable onPress={() => void resend()} disabled={resendIn > 0} hitSlop={8}>
              <Text style={[styles.link, resendIn > 0 && styles.linkDisabled]}>
                {resendIn > 0 ? `Poslat nový kód za ${resendIn} s` : 'Poslat nový kód'}
              </Text>
            </Pressable>
            <Pressable onPress={() => void signOut()} hitSlop={8}>
              <Text style={styles.quietLink}>Odhlásit se</Text>
            </Pressable>
          </View>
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
    paddingVertical: spacing.xxl,
    gap: spacing.xl,
    justifyContent: 'center',
  },
  iconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.purplePale,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heading: { gap: spacing.sm },
  title: {
    fontSize: fontSize.xxl,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: -0.8,
  },
  subtitle: { fontSize: fontSize.md, lineHeight: 23, color: colors.inkMuted },
  email: { color: colors.ink, fontWeight: '700' },
  codeInput: { fontSize: 26, letterSpacing: 8, fontWeight: '700' },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.dangerPale,
    borderRadius: radius.sm,
    padding: spacing.md,
  },
  errorText: { flex: 1, fontSize: fontSize.sm, color: colors.danger, lineHeight: 20 },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.successPale,
    borderRadius: radius.sm,
    padding: spacing.md,
  },
  infoText: { flex: 1, fontSize: fontSize.sm, color: colors.success, lineHeight: 20 },
  actions: { alignItems: 'center', gap: spacing.lg },
  link: { fontSize: fontSize.sm, fontWeight: '700', color: colors.purpleDark },
  linkDisabled: { color: colors.inkFaint },
  quietLink: { fontSize: fontSize.sm, color: colors.inkMuted },
})
