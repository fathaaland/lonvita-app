import { StyleSheet, Text, View } from 'react-native'

import { colors, fontSize, spacing } from '@/theme'

export function LoadingView({ label = 'Načítám…' }: { label?: string }) {
  return (
    <View style={styles.wrapper}>
      <View style={styles.pulse} />
      <Text style={styles.label}>{label}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  wrapper: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.xl,
  },
  pulse: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.purpleLight,
    opacity: 0.35,
  },
  label: {
    fontSize: fontSize.sm,
    color: colors.inkMuted,
  },
})
