import { StyleSheet, Text, View } from 'react-native'

import { colors, fontSize } from '@/theme'

/** Wordmark: Lonvita in graphite with the brand's purple dot. */
export function Logo({ size = fontSize.xxl }: { size?: number }) {
  return (
    <View style={styles.row}>
      <Text style={[styles.word, { fontSize: size }]}>Lonvita</Text>
      <View style={[styles.dot, { width: size * 0.18, height: size * 0.18, borderRadius: size }]} />
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 3,
  },
  word: {
    fontWeight: '800',
    letterSpacing: -1,
    color: colors.ink,
  },
  dot: {
    backgroundColor: colors.purple,
    marginBottom: 5,
  },
})
