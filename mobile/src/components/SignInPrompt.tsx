import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { Pressable, StyleSheet, Text, View } from 'react-native'

import { Button } from '@/components/Button'
import { colors, fontSize, radius, spacing } from '@/theme'

type Props = {
  title: string
  message: string
  icon?: keyof typeof Ionicons.glyphMap
}

/** The signed-out state of a tab that needs an account. Browsing stays open; acting does not. */
export function SignInPrompt({ title, message, icon = 'lock-closed-outline' }: Props) {
  const router = useRouter()

  return (
    <View style={styles.card}>
      <View style={styles.icon}>
        <Ionicons name={icon} size={26} color={colors.purpleDark} />
      </View>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.message}>{message}</Text>
      <Button label="Přihlásit se" onPress={() => router.push('/(auth)/login')} />
      <Pressable
        accessibilityRole="link"
        onPress={() => router.push('/(auth)/register')}
        hitSlop={8}
      >
        <Text style={styles.link}>Ještě nemám účet — zaregistrovat se</Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.md,
    marginHorizontal: spacing.lg,
  },
  icon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.purplePale,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: fontSize.lg,
    fontWeight: '800',
    color: colors.ink,
    textAlign: 'center',
  },
  message: {
    fontSize: fontSize.sm,
    color: colors.inkMuted,
    textAlign: 'center',
    lineHeight: 21,
  },
  link: { fontSize: fontSize.sm, fontWeight: '700', color: colors.purpleDark },
})
