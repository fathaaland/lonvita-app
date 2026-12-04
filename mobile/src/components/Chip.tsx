import { StyleSheet, Text, View } from 'react-native'

import { colors, fontSize, radius, spacing } from '@/theme'

type Tone = 'purple' | 'success' | 'warning' | 'danger' | 'neutral'

const TONES: Record<Tone, { background: string; text: string }> = {
  purple: { background: colors.purplePale, text: colors.purpleDark },
  success: { background: colors.successPale, text: colors.success },
  warning: { background: colors.warningPale, text: colors.warning },
  danger: { background: colors.dangerPale, text: colors.danger },
  neutral: { background: colors.sandPale, text: colors.inkMuted },
}

export function Chip({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  const palette = TONES[tone]
  return (
    <View style={[styles.chip, { backgroundColor: palette.background }]}>
      <Text style={[styles.text, { color: palette.text }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  chip: {
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    alignSelf: 'flex-start',
  },
  text: {
    fontSize: fontSize.xs,
    fontWeight: '700',
  },
})
