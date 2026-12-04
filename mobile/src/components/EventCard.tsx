import { Ionicons } from '@expo/vector-icons'
import { Image } from 'expo-image'
import { Pressable, StyleSheet, Text, View } from 'react-native'

import { Chip } from '@/components/Chip'
import { mediaUrl } from '@/lib/api'
import { formatDate, formatDistance, formatTimeRange, isPast } from '@/lib/format'
import { colors, fontSize, radius, shadow, spacing } from '@/theme'
import type { EventRow } from '@/types'

type Props = {
  event: EventRow
  distance?: number | null
  /** Shown when browsing every municipality, so a card says which obec it belongs to. */
  municipalityName?: string | null
  onPress: () => void
}

export function EventCard({ event, distance, municipalityName, onPress }: Props) {
  const image = mediaUrl(event.image_url)
  const past = isPast(event.date_time)
  const cancelled = event.status === 'cancelled'
  const full = event.status === 'full'

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${event.title}, ${formatDate(event.date_time)}`}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={styles.imageWrap}>
        {image ? (
          <Image
            source={{ uri: image }}
            style={styles.image}
            contentFit="cover"
            transition={180}
            accessibilityIgnoresInvertColors
          />
        ) : (
          <View style={[styles.image, styles.imageFallback]}>
            <Ionicons name="leaf-outline" size={32} color={colors.purpleLight} />
          </View>
        )}
        <View style={styles.dateBadge}>
          <Text style={styles.dateBadgeText}>{formatDate(event.date_time)}</Text>
        </View>
        {cancelled || past || full ? (
          <View style={styles.stateBadge}>
            <Text style={styles.stateBadgeText}>
              {cancelled ? 'Zrušeno' : past ? 'Proběhlo' : 'Obsazeno'}
            </Text>
          </View>
        ) : null}
      </View>

      <View style={styles.body}>
        <Text style={styles.title} numberOfLines={2}>
          {event.title}
        </Text>
        <View style={styles.metaRow}>
          <Ionicons name="time-outline" size={15} color={colors.inkMuted} />
          <Text style={styles.meta}>
            {formatTimeRange(event.date_time, event.end_date_time)}
            {distance != null ? ` · ${formatDistance(distance)}` : ''}
          </Text>
        </View>
        <View style={styles.metaRow}>
          <Ionicons name="location-outline" size={15} color={colors.inkMuted} />
          <Text style={styles.meta} numberOfLines={1}>
            {event.location_text}
          </Text>
        </View>
        <View style={styles.chipRow}>
          {municipalityName ? <Chip label={municipalityName} tone="neutral" /> : null}
          {event.organization ? <Chip label={event.organization.name} tone="purple" /> : null}
          {event.is_volunteering ? <Chip label="Dobrovolníci" tone="success" /> : null}
          {event.is_paid ? <Chip label="Placené" tone="warning" /> : null}
        </View>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow.card,
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.995 }],
  },
  imageWrap: {
    height: 160,
    backgroundColor: colors.sandPale,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  imageFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateBadge: {
    position: 'absolute',
    left: spacing.md,
    top: spacing.md,
    backgroundColor: 'rgba(255,255,255,0.94)',
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  dateBadgeText: {
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: colors.purpleDark,
  },
  stateBadge: {
    position: 'absolute',
    right: spacing.md,
    top: spacing.md,
    backgroundColor: 'rgba(47,47,47,0.82)',
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  stateBadgeText: {
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  body: {
    padding: spacing.lg,
    gap: spacing.sm,
  },
  title: {
    fontSize: fontSize.lg,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: -0.2,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  meta: {
    flex: 1,
    fontSize: fontSize.sm,
    color: colors.inkMuted,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
})
