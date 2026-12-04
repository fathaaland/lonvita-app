/** Lonvita's visual language, carried over from the web design system: ivory paper, purple ink,
 * sage and sand as quiet secondaries. Sizes are plain numbers (dp), not rem. */

export const colors = {
  background: '#F8EFE7',
  surface: '#FFFFFF',
  surfaceMuted: '#F1EAE3',
  ink: '#2F2F2F',
  inkMuted: '#6B6560',
  inkFaint: '#9B948D',

  purple: '#A64CA8',
  purpleDark: '#823B84',
  purpleLight: '#C471C5',
  purplePale: '#F2E0F2',

  sage: '#7D9375',
  sagePale: '#E8F0E6',
  sand: '#D8CFC5',
  sandPale: '#F0EBE5',

  danger: '#B3403A',
  dangerPale: '#F8E4E1',
  success: '#3F7A4B',
  successPale: '#E4F0E6',
  warning: '#9A6A1E',
  warningPale: '#F7EDD8',

  border: '#E6DCD2',
  borderStrong: '#D3C6B9',
  overlay: 'rgba(30, 24, 20, 0.45)',
} as const

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const

export const radius = {
  sm: 8,
  md: 14,
  lg: 20,
  xl: 28,
  pill: 999,
} as const

export const fontSize = {
  xs: 12,
  sm: 14,
  md: 16,
  lg: 18,
  xl: 22,
  xxl: 28,
  display: 34,
} as const

export const shadow = {
  card: {
    shadowColor: '#3A2A1E',
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
} as const
