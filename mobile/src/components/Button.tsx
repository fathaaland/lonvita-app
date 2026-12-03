import { Ionicons } from '@expo/vector-icons'
import { forwardRef } from 'react'
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native'

import { colors, fontSize, radius, spacing } from '@/theme'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
type Size = 'md' | 'sm'

type ButtonProps = Omit<PressableProps, 'style' | 'children'> & {
  label: string
  variant?: Variant
  size?: Size
  loading?: boolean
  icon?: keyof typeof Ionicons.glyphMap
  style?: StyleProp<ViewStyle>
}

/** The one button in the app: purple for the main action, pale for the secondary, text for quiet. */
export const Button = forwardRef<React.ComponentRef<typeof Pressable>, ButtonProps>(function Button(
  { label, variant = 'primary', size = 'md', loading = false, icon, disabled, style, ...rest },
  ref,
) {
  const isDisabled = disabled || loading
  const palette = {
    primary: { background: colors.purple, border: colors.purple, text: '#FFFFFF' },
    secondary: { background: colors.purplePale, border: colors.purplePale, text: colors.purpleDark },
    ghost: { background: 'transparent', border: colors.border, text: colors.ink },
    danger: { background: colors.dangerPale, border: colors.dangerPale, text: colors.danger },
  }[variant]

  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(isDisabled), busy: loading }}
      disabled={isDisabled}
      style={({ pressed }) => [
        styles.base,
        size === 'sm' && styles.small,
        {
          backgroundColor: palette.background,
          borderColor: palette.border,
          opacity: isDisabled ? 0.55 : pressed ? 0.85 : 1,
        },
        style,
      ]}
      {...rest}
    >
      {loading ? (
        <ActivityIndicator color={palette.text} />
      ) : (
        <>
          {icon ? <Ionicons name={icon} size={size === 'sm' ? 16 : 19} color={palette.text} /> : null}
          <Text
            style={[
              styles.label,
              size === 'sm' && styles.labelSmall,
              { color: palette.text },
            ]}
          >
            {label}
          </Text>
        </>
      )}
    </Pressable>
  )
})

const styles = StyleSheet.create({
  base: {
    minHeight: 52,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  small: {
    minHeight: 40,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
  },
  label: {
    fontSize: fontSize.md,
    fontWeight: '700',
  },
  labelSmall: {
    fontSize: fontSize.sm,
  },
})
