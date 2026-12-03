import { Ionicons } from '@expo/vector-icons'
import { useMemo, useState } from 'react'
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { colors, fontSize, radius, spacing } from '@/theme'

export type PickerOption = {
  id: string
  label: string
  description?: string
}

type Props = {
  visible: boolean
  title: string
  subtitle?: string
  options: PickerOption[]
  selectedId: string | null
  onSelect: (id: string) => void
  onClose: () => void
  searchPlaceholder?: string
}

/**
 * One searchable, full-screen list — the native stand-in for the web's municipality map/dialog and
 * every other "choose one" control. The list is scrollable and the search field filters by name.
 */
export function PickerSheet({
  visible,
  title,
  subtitle,
  options,
  selectedId,
  onSelect,
  onClose,
  searchPlaceholder = 'Hledat…',
}: Props) {
  const [search, setSearch] = useState('')

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (!needle) return options
    return options.filter((option) => option.label.toLowerCase().includes(needle))
  }, [options, search])

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right', 'bottom']}>
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <View style={styles.titleText}>
              <Text style={styles.title}>{title}</Text>
              {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Zavřít"
              onPress={() => {
                setSearch('')
                onClose()
              }}
              style={styles.close}
              hitSlop={8}
            >
              <Ionicons name="close" size={22} color={colors.ink} />
            </Pressable>
          </View>

          {options.length > 8 ? (
            <View style={styles.searchRow}>
              <Ionicons name="search-outline" size={18} color={colors.inkMuted} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder={searchPlaceholder}
                placeholderTextColor={colors.inkFaint}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.searchInput}
              />
            </View>
          ) : null}
        </View>

        <FlatList
          data={filtered}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          renderItem={({ item }) => {
            const selected = item.id === selectedId
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => {
                  setSearch('')
                  onSelect(item.id)
                }}
                style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
              >
                <View style={styles.rowText}>
                  <Text style={[styles.rowLabel, selected && styles.rowLabelSelected]}>
                    {item.label}
                  </Text>
                  {item.description ? (
                    <Text style={styles.rowDescription}>{item.description}</Text>
                  ) : null}
                </View>
                {selected ? (
                  <Ionicons name="checkmark-circle" size={22} color={colors.purple} />
                ) : null}
              </Pressable>
            )
          }}
          ListEmptyComponent={
            <Text style={styles.empty}>Nic jsme nenašli. Zkuste jiný název.</Text>
          }
        />
      </SafeAreaView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
    gap: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  titleText: { flex: 1, gap: 2 },
  title: {
    fontSize: fontSize.xl,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: -0.5,
  },
  subtitle: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  close: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    minHeight: 48,
  },
  searchInput: { flex: 1, fontSize: fontSize.md, color: colors.ink, paddingVertical: spacing.sm },
  list: { padding: spacing.lg, paddingBottom: spacing.xxl },
  separator: { height: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    minHeight: 56,
  },
  rowPressed: { opacity: 0.85 },
  rowText: { flex: 1, gap: 2 },
  rowLabel: { fontSize: fontSize.md, color: colors.ink, fontWeight: '600' },
  rowLabelSelected: { color: colors.purpleDark, fontWeight: '800' },
  rowDescription: { fontSize: fontSize.xs, color: colors.inkMuted },
  empty: {
    textAlign: 'center',
    color: colors.inkMuted,
    fontSize: fontSize.sm,
    paddingVertical: spacing.xxl,
  },
})
