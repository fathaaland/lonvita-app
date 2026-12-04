import { Ionicons } from '@expo/vector-icons'
import { useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'

import { Button } from '@/components/Button'
import { searchLocations, type GeocodeResult } from '@/lib/events'
import {
  createSuperAdminMunicipality,
  deleteSuperAdminMunicipality,
  updateSuperAdminMunicipality,
  type SuperAdminMunicipality,
} from '@/lib/superadmin'
import { colors, fontSize, radius, spacing } from '@/theme'

type Location = { lat: number; lng: number; label: string }

/** Creating or editing one obec — name, description and the point on the map the app's lists sort
 * by. The map of the web is a search here, as everywhere else in the app. */
export function MunicipalityFormModal({
  municipality,
  visible,
  onClose,
  onSaved,
}: {
  /** null = a new obec. */
  municipality: SuperAdminMunicipality | null
  visible: boolean
  onClose: () => void
  onSaved: () => void
}) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [location, setLocation] = useState<Location | null>(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<GeocodeResult[]>([])
  const [searching, setSearching] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const latestSearch = useRef(0)

  useEffect(() => {
    if (!visible) return
    setName(municipality?.name ?? '')
    setDescription(municipality?.description ?? '')
    const initial =
      municipality?.lat != null && municipality.lng != null
        ? { lat: municipality.lat, lng: municipality.lng, label: municipality.name }
        : null
    setLocation(initial)
    setQuery(initial?.label ?? '')
    setResults([])
    setError(null)
  }, [visible, municipality])

  // Search the address through the server's Nominatim proxy, a keystroke pause at a time.
  useEffect(() => {
    if (!visible) return
    const trimmed = query.trim()
    if (trimmed.length < 3 || (location && location.label === query)) {
      setResults([])
      setSearching(false)
      return
    }
    const request = ++latestSearch.current
    const timer = setTimeout(() => {
      setSearching(true)
      void searchLocations(trimmed)
        .then((found) => {
          if (request === latestSearch.current) setResults(found)
        })
        .catch(() => {
          if (request === latestSearch.current) setResults([])
        })
        .finally(() => {
          if (request === latestSearch.current) setSearching(false)
        })
    }, 450)
    return () => clearTimeout(timer)
  }, [visible, query, location])

  const changeQuery = (value: string) => {
    setQuery(value)
    if (location && value !== location.label) setLocation(null)
  }

  const save = async () => {
    if (!name.trim() || !location) {
      setError('Vyplňte název a vyberte obec na mapě.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const input = { name, description, lat: location.lat, lng: location.lng }
      if (municipality) {
        await updateSuperAdminMunicipality(municipality.id, input)
      } else {
        await createSuperAdminMunicipality(input)
      }
      onSaved()
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Obec se nepodařilo uložit.')
    } finally {
      setSaving(false)
    }
  }

  const remove = () => {
    if (!municipality) return
    Alert.alert(
      `Smazat obec ${municipality.name}?`,
      'Smazáním zmizí i její akce, organizace a vazby. Pokud má obec jen přestat používat Lonvitu, řeší se to ukončením licence, ne smazáním.',
      [
        { text: 'Ponechat', style: 'cancel' },
        {
          text: 'Smazat obec',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setDeleting(true)
              try {
                await deleteSuperAdminMunicipality(municipality.id)
                onSaved()
                onClose()
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : 'Obec se nepodařilo smazat.')
              } finally {
                setDeleting(false)
              }
            })()
          },
        },
      ],
    )
  }

  const close = () => {
    if (saving || deleting) return
    onClose()
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={close}>
      <View style={styles.overlay}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.keyboard}
        >
          <View style={styles.card}>
            <View style={styles.header}>
              <Text style={styles.title}>
                {municipality ? `Upravit ${municipality.name}` : 'Nová obec'}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Zavřít"
                onPress={close}
                hitSlop={8}
              >
                <Ionicons name="close" size={22} color={colors.ink} />
              </Pressable>
            </View>

            <ScrollView
              contentContainerStyle={styles.body}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <Text style={styles.label}>Název obce *</Text>
              <TextInput
                value={name}
                onChangeText={setName}
                placeholder="Např. Lhota"
                placeholderTextColor={colors.inkFaint}
                style={styles.input}
              />

              <Text style={styles.label}>Popis</Text>
              <TextInput
                value={description}
                onChangeText={setDescription}
                placeholder="Krátký popis obce pro její stránku"
                placeholderTextColor={colors.inkFaint}
                multiline
                style={[styles.input, styles.textArea]}
              />

              <Text style={styles.label}>Poloha obce *</Text>
              <View style={styles.searchRow}>
                <Ionicons name="search-outline" size={18} color={colors.inkMuted} />
                <TextInput
                  value={query}
                  onChangeText={changeQuery}
                  placeholder="Hledat obec nebo adresu"
                  placeholderTextColor={colors.inkFaint}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={styles.searchInput}
                />
                {searching ? <ActivityIndicator size="small" color={colors.purple} /> : null}
              </View>
              {location ? (
                <View style={styles.picked}>
                  <Ionicons name="location" size={16} color={colors.purpleDark} />
                  <Text style={styles.pickedText}>
                    {location.lat.toFixed(5)}, {location.lng.toFixed(5)}
                  </Text>
                </View>
              ) : (
                <Text style={styles.hint}>
                  Napište alespoň tři znaky a vyberte správné místo z nabídky.
                </Text>
              )}
              {results.length > 0 ? (
                <View style={styles.results}>
                  {results.map((result) => (
                    <Pressable
                      key={`${result.lat},${result.lng},${result.label}`}
                      accessibilityRole="button"
                      onPress={() => {
                        setLocation(result)
                        setQuery(result.label)
                        setResults([])
                      }}
                      style={styles.result}
                    >
                      <Ionicons name="location-outline" size={16} color={colors.inkMuted} />
                      <Text style={styles.resultText}>{result.label}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}

              {error ? <Text style={styles.error}>{error}</Text> : null}
            </ScrollView>

            <View style={styles.actions}>
              {municipality ? (
                <Button
                  label="Smazat"
                  variant="danger"
                  size="sm"
                  loading={deleting}
                  onPress={remove}
                  style={styles.flexButton}
                />
              ) : null}
              <Button
                label={municipality ? 'Uložit' : 'Vytvořit obec'}
                size="sm"
                loading={saving}
                disabled={!name.trim() || !location}
                onPress={() => void save()}
                style={styles.flexButton}
              />
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: spacing.md },
  keyboard: { maxHeight: '92%' },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { flex: 1, fontSize: fontSize.lg, fontWeight: '800', color: colors.ink },
  body: { gap: spacing.xs, paddingBottom: spacing.sm },
  label: { fontSize: fontSize.sm, fontWeight: '700', color: colors.inkMuted, marginTop: spacing.xs },
  input: {
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: fontSize.sm,
    color: colors.ink,
  },
  textArea: { minHeight: 78, textAlignVertical: 'top' },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    minHeight: 48,
  },
  searchInput: { flex: 1, fontSize: fontSize.sm, color: colors.ink, paddingVertical: 8 },
  picked: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  pickedText: { fontSize: fontSize.xs, color: colors.purpleDark, fontWeight: '700' },
  hint: { fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 17 },
  results: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  result: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceMuted,
  },
  resultText: { flex: 1, fontSize: fontSize.sm, color: colors.ink },
  error: { fontSize: fontSize.sm, color: colors.danger, marginTop: spacing.xs },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  flexButton: { flex: 1 },
})
