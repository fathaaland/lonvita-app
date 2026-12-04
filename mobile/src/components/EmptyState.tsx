import { StyleSheet, Text, View } from 'react-native'

import { colors, fontSize, radius, spacing } from '@/theme'

type Props = {
  title: string
  message?: string
  action?: React.ReactNode
}

/** Shared empty state — a soft icon-free card so the screens read as one app. */
export function EmptyState({ title, message, action }: Props) {
  return (
    <View style={styles.card}>
      <View style={styles.dot} />
      <Text style={styles.title}>{title}</Text>
      {message ? <Text style={styles.message}>{message}</Text> : null}
      {action ? <View style={styles.action}>{action}</View> : null}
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
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
  },
  dot: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.purplePale,
    marginBottom: spacing.xs,
  },
  title: {
    fontSize: fontSize.md,
    fontWeight: '700',
    color: colors.ink,
    textAlign: 'center',
  },
  message: {
    fontSize: fontSize.sm,
    color: colors.inkMuted,
    textAlign: 'center',
    lineHeight: 20,
  },
  action: {
    marginTop: spacing.sm,
    alignSelf: 'stretch',
  },
})
