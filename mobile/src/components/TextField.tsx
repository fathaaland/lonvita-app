import { Ionicons } from '@expo/vector-icons'
import { forwardRef, useState } from 'react'
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native'

import { colors, fontSize, radius, spacing } from '@/theme'

type TextFieldProps = TextInputProps & {
  label: string
  hint?: string
  error?: string | null
  secure?: boolean
}

export const TextField = forwardRef<React.ComponentRef<typeof TextInput>, TextFieldProps>(function TextField(
  { label, hint, error, secure = false, style, ...rest },
  ref,
) {
  const [revealed, setRevealed] = useState(false)

  return (
    <View style={styles.wrapper}>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.inputRow, error ? styles.inputError : null]}>
        <TextInput
          ref={ref}
          style={[styles.input, style]}
          placeholderTextColor={colors.inkFaint}
          secureTextEntry={secure && !revealed}
          autoCapitalize="none"
          autoCorrect={false}
          {...rest}
        />
        {secure ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={revealed ? 'Skrýt heslo' : 'Zobrazit heslo'}
            hitSlop={8}
            onPress={() => setRevealed((value) => !value)}
          >
            <Ionicons
              name={revealed ? 'eye-off-outline' : 'eye-outline'}
              size={20}
              color={colors.inkMuted}
            />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <Text style={styles.error}>{error}</Text>
      ) : hint ? (
        <Text style={styles.hint}>{hint}</Text>
      ) : null}
    </View>
  )
})

const styles = StyleSheet.create({
  wrapper: {
    gap: spacing.sm,
  },
  label: {
    fontSize: fontSize.sm,
    fontWeight: '600',
    color: colors.inkMuted,
  },
  inputRow: {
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
  inputError: {
    borderColor: colors.danger,
  },
  input: {
    flex: 1,
    paddingVertical: spacing.md,
    fontSize: fontSize.md,
    color: colors.ink,
  },
  hint: {
    fontSize: fontSize.xs,
    color: colors.inkFaint,
  },
  error: {
    fontSize: fontSize.xs,
    color: colors.danger,
  },
})
