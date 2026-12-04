import { Ionicons } from '@expo/vector-icons'
import { useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'

import { Button } from '@/components/Button'
import { submitEventFeedback } from '@/lib/feedback'
import type { MyRegistration } from '@/types'
import { colors, fontSize, radius, spacing } from '@/theme'

type Props = {
  registration: MyRegistration | null
  onClose: () => void
  onSubmitted: (registrationId: string) => void
}

export function EventFeedbackSheet({ registration, onClose, onSubmitted }: Props) {
  const [satisfaction, setSatisfaction] = useState(0)
  const [feltWelcome, setFeltWelcome] = useState(0)
  const [metSomeoneNew, setMetSomeoneNew] = useState(false)
  const [cameAlone, setCameAlone] = useState(false)
  const [comment, setComment] = useState('')
  const [saving, setSaving] = useState(false)

  const registrationId = registration?.id ?? null
  useEffect(() => {
    if (!registrationId) return
    setSatisfaction(0)
    setFeltWelcome(0)
    setMetSomeoneNew(false)
    setCameAlone(false)
    setComment('')
  }, [registrationId])

  const close = () => {
    if (!saving) onClose()
  }

  const submit = async () => {
    if (!registration) return
    if (satisfaction < 1) {
      Alert.alert('Chybí hodnocení', 'Ohodnoťte prosím celkovou spokojenost.')
      return
    }
    setSaving(true)
    try {
      await submitEventFeedback({
        registrationId: registration.id,
        satisfactionRating: satisfaction,
        feltWelcomeRating: feltWelcome || undefined,
        metSomeoneNew,
        cameAlone,
        comment,
      })
      onSubmitted(registration.id)
    } catch (cause) {
      Alert.alert(
        'Zpětnou vazbu se nepodařilo odeslat',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      visible={Boolean(registration)}
      transparent
      animationType="fade"
      onRequestClose={close}
    >
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={styles.title}>Jak se vám líbilo?</Text>
              <Text style={styles.subtitle} numberOfLines={2}>
                {registration?.events?.title ?? ''}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Zavřít"
              hitSlop={10}
              onPress={close}
              disabled={saving}
            >
              <Ionicons name="close" size={24} color={colors.inkMuted} />
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <StarPicker
              label="Celková spokojenost *"
              value={satisfaction}
              onChange={setSatisfaction}
            />
            <StarPicker
              label="Cítili jste se vítáni? (nepovinné)"
              value={feltWelcome}
              onChange={setFeltWelcome}
            />

            <ToggleRow
              label="Potkali jste někoho nového?"
              checked={metSomeoneNew}
              onPress={() => setMetSomeoneNew((current) => !current)}
            />
            <ToggleRow
              label="Přišli jste sami?"
              checked={cameAlone}
              onPress={() => setCameAlone((current) => !current)}
            />

            <View style={styles.commentBox}>
              <Text style={styles.label}>Komentář pro pořadatele (nepovinné)</Text>
              <TextInput
                value={comment}
                onChangeText={setComment}
                placeholder="Co se povedlo, co by šlo příště lépe…"
                placeholderTextColor={colors.inkFaint}
                multiline
                maxLength={500}
                style={styles.commentInput}
              />
            </View>
          </ScrollView>

          <Button
            label={saving ? 'Odesílám…' : 'Odeslat hodnocení'}
            onPress={() => void submit()}
            loading={saving}
            disabled={saving}
          />
          {saving ? <ActivityIndicator color={colors.purple} style={styles.spinner} /> : null}
        </View>
      </View>
    </Modal>
  )
}

function StarPicker({
  label,
  value,
  onChange,
}: {
  label: string
  value: number
  onChange: (value: number) => void
}) {
  return (
    <View style={styles.starBox}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.stars}>
        {[1, 2, 3, 4, 5].map((star) => (
          <Pressable
            key={star}
            accessibilityRole="button"
            accessibilityLabel={`${star} z 5`}
            accessibilityState={{ selected: star <= value }}
            hitSlop={6}
            onPress={() => onChange(star)}
          >
            <Ionicons
              name={star <= value ? 'star' : 'star-outline'}
              size={32}
              color={colors.warning}
            />
          </Pressable>
        ))}
      </View>
    </View>
  )
}

function ToggleRow({
  label,
  checked,
  onPress,
}: {
  label: string
  checked: boolean
  onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      onPress={onPress}
      style={styles.toggleRow}
    >
      <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
        {checked ? <Ionicons name="checkmark" size={15} color="#FFFFFF" /> : null}
      </View>
      <Text style={styles.toggleLabel}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  card: {
    maxHeight: '88%',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  headerText: { flex: 1, gap: 2 },
  title: { fontSize: fontSize.xl, fontWeight: '800', color: colors.ink, letterSpacing: -0.4 },
  subtitle: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  content: { gap: spacing.lg, paddingVertical: spacing.xs },
  starBox: { gap: spacing.sm },
  label: { fontSize: fontSize.sm, fontWeight: '700', color: colors.inkMuted },
  stars: { flexDirection: 'row', gap: spacing.sm },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: { backgroundColor: colors.purple, borderColor: colors.purple },
  toggleLabel: { flex: 1, fontSize: fontSize.sm, color: colors.ink },
  commentBox: { gap: spacing.sm },
  commentInput: {
    minHeight: 96,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    fontSize: fontSize.sm,
    color: colors.ink,
    textAlignVertical: 'top',
  },
  spinner: { marginTop: spacing.xs },
})
