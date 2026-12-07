import { Ionicons } from '@expo/vector-icons'
import { useEffect, useMemo, useState } from 'react'
import {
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
import { Chip } from '@/components/Chip'
import { EmptyState } from '@/components/EmptyState'
import { PickerSheet } from '@/components/PickerSheet'
import {
  createMicroregion,
  deleteMicroregion,
  loadMicroregionImpact,
  loadMicroregions,
  updateMicroregion,
  type Microregion,
  type SuperAdminMunicipality,
} from '@/lib/superadmin'
import { colors, fontSize, radius, spacing } from '@/theme'

type Draft = {
  id: string | null
  name: string
  mainId: string
  memberIds: string[]
}

/** Mikroregiony: obce that share events, volunteers and co-organizing. An obec belongs to at most
 * one region; taking one out warns about the joint events it would touch. */
export function SuperadminMicroregions({
  municipalities,
}: {
  municipalities: SuperAdminMunicipality[]
}) {
  const [regions, setRegions] = useState<Microregion[] | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [mainPickerOpen, setMainPickerOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const nameOf = useMemo(
    () => new Map(municipalities.map((municipality) => [municipality.id, municipality.name])),
    [municipalities],
  )
  const hasAdmin = useMemo(
    () =>
      new Map(municipalities.map((municipality) => [municipality.id, municipality.has_admin])),
    [municipalities],
  )

  const load = async () => {
    try {
      setRegions(await loadMicroregions())
    } catch {
      setRegions([])
    }
  }

  useEffect(() => {
    void load()
  }, [])

  /** Which region each obec is in — an obec is offered to one region only. */
  const regionOf = useMemo(() => {
    const map = new Map<string, Microregion>()
    for (const region of regions ?? []) {
      for (const id of region.municipality_ids) map.set(id, region)
    }
    return map
  }, [regions])

  const openNew = () => {
    setError(null)
    setDraft({ id: null, name: '', mainId: '', memberIds: [] })
  }

  const openEdit = (region: Microregion) => {
    setError(null)
    setDraft({
      id: region.id,
      name: region.name,
      mainId: region.main_municipality_id ?? '',
      memberIds: region.municipality_ids,
    })
  }

  const toggleMember = (id: string, on: boolean) => {
    setDraft((current) => {
      if (!current) return current
      const memberIds = on
        ? [...current.memberIds, id]
        : current.memberIds.filter((member) => member !== id)
      const mainId = memberIds.includes(current.mainId)
        ? current.mainId
        : (memberIds[0] ?? '')
      return { ...current, memberIds, mainId }
    })
  }

  const save = async (confirmed = false) => {
    if (!draft) return
    if (!draft.name.trim()) {
      setError('Zadejte název mikroregionu.')
      return
    }
    if (draft.memberIds.length === 0) {
      setError('Vyberte aspoň jednu obec.')
      return
    }
    // Taking obce apart touches the events they co-organize together — show which, first.
    if (draft.id && !confirmed) {
      const touched = await loadMicroregionImpact(draft.id, draft.memberIds).catch(() => [])
      if (touched.length > 0) {
        Alert.alert(
          'Společné akce zůstanou',
          `Tato změna se dotkne ${touched.length} společných akcí, které už běží: ${touched
            .slice(0, 5)
            .map((event) => event.title)
            .join(', ')}${touched.length > 5 ? '…' : ''}. Doběhnou ve stávající sestavě.`,
          [
            { text: 'Zpět', style: 'cancel' },
            { text: 'Uložit', onPress: () => void save(true) },
          ],
        )
        return
      }
    }
    setSaving(true)
    setError(null)
    try {
      const input = {
        name: draft.name,
        mainMunicipalityId: draft.mainId,
        municipalityIds: draft.memberIds,
      }
      if (draft.id) {
        await updateMicroregion(draft.id, input)
      } else {
        await createMicroregion(input)
      }
      setDraft(null)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Mikroregion se nepodařilo uložit.')
    } finally {
      setSaving(false)
    }
  }

  const remove = (region: Microregion) => {
    Alert.alert(
      `Zrušit mikroregion ${region.name}?`,
      'Obce zůstanou, jen už nebudou sdílet akce, dobrovolníky a spolupořadatelství. Společné akce, které už běží, doběhnou ve stávající sestavě; nepřijaté pozvánky napříč obcemi se zruší. Admini obcí dostanou oznámení.',
      [
        { text: 'Ponechat', style: 'cancel' },
        {
          text: 'Zrušit mikroregion',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setDeleting(true)
              try {
                await deleteMicroregion(region.id)
                await load()
              } catch (cause) {
                Alert.alert(
                  'Mikroregion se nepodařilo zrušit',
                  cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
                )
              } finally {
                setDeleting(false)
              }
            })()
          },
        },
      ],
    )
  }

  if (regions === null) {
    return <EmptyState title="Načítám mikroregiony…" message="Chvíli prosím." />
  }

  const memberOptions = draft
    ? draft.memberIds.map((id) => ({ id, label: nameOf.get(id) ?? `Obec ${id}` }))
    : []

  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <View style={styles.headerText}>
            <Text style={styles.cardTitle}>Mikroregiony</Text>
          </View>
          <Button
            label="Nový"
            icon="add-outline"
            size="sm"
            variant="secondary"
            onPress={openNew}
          />
        </View>
        <Text style={styles.description}>
          Obce v mikroregionu vidí navzájem své akce, jejich dobrovolníci pomáhají i v ostatních
          obcích regionu a obce i organizace mohou spolupořádat akce napříč regionem. Ostatní
          (zakládání akcí, role, správa obce) zůstává po obcích. Obec může být jen v jednom
          mikroregionu.
        </Text>
      </View>

      {regions.length === 0 ? (
        <EmptyState
          title="Zatím žádný mikroregion"
          message="Propojte obce, které chtějí sdílet akce a dobrovolníky."
        />
      ) : (
        <View style={styles.list}>
          {regions.map((region) => (
            <View key={region.id} style={styles.regionCard}>
              <View style={styles.headerRow}>
                <Text style={styles.regionName} numberOfLines={1}>
                  {region.name}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Upravit mikroregion ${region.name}`}
                  onPress={() => openEdit(region)}
                  hitSlop={6}
                  style={styles.iconButton}
                >
                  <Ionicons name="pencil-outline" size={18} color={colors.inkMuted} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Zrušit mikroregion ${region.name}`}
                  disabled={deleting}
                  onPress={() => remove(region)}
                  hitSlop={6}
                  style={styles.iconButton}
                >
                  <Ionicons name="trash-outline" size={18} color={colors.inkMuted} />
                </Pressable>
              </View>
              <View style={styles.members}>
                {region.municipality_ids.map((id) => {
                  const main = id === region.main_municipality_id
                  return (
                    <Chip
                      key={id}
                      label={`${main ? '★ ' : ''}${nameOf.get(id) ?? `Obec ${id}`}`}
                      tone={main ? 'purple' : 'neutral'}
                    />
                  )
                })}
              </View>
            </View>
          ))}
        </View>
      )}

      <Modal
        visible={draft !== null}
        transparent
        animationType="slide"
        onRequestClose={() => (saving || deleting ? undefined : setDraft(null))}
      >
        <View style={styles.overlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {draft?.id ? 'Upravit mikroregion' : 'Nový mikroregion'}
            </Text>
            <Text style={styles.modalHint}>
              Vyberte obce, které budou sdílet akce, dobrovolníky a spolupořadatelství.
            </Text>

            <Text style={styles.label}>Název</Text>
            <TextInput
              value={draft?.name ?? ''}
              onChangeText={(name) => setDraft((current) => (current ? { ...current, name } : current))}
              maxLength={120}
              placeholder="Např. Mikroregion Podřipsko"
              placeholderTextColor={colors.inkFaint}
              style={styles.input}
            />

            <Text style={styles.label}>Obce</Text>
            <ScrollView style={styles.memberList} nestedScrollEnabled>
              {municipalities.map((municipality) => {
                const other = regionOf.get(municipality.id)
                const taken = Boolean(other && other.id !== draft?.id)
                const checked = draft?.memberIds.includes(municipality.id) ?? false
                return (
                  <Pressable
                    key={municipality.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked, disabled: taken }}
                    disabled={taken}
                    onPress={() => toggleMember(municipality.id, !checked)}
                    style={[styles.memberRow, taken && styles.memberRowTaken]}
                  >
                    <Ionicons
                      name={checked ? 'checkbox' : 'square-outline'}
                      size={20}
                      color={checked ? colors.purple : colors.inkFaint}
                    />
                    <Text style={styles.memberName} numberOfLines={1}>
                      {municipality.name}
                    </Text>
                    {hasAdmin.get(municipality.id) === false ? (
                      <Text style={styles.memberWarning}>bez správce</Text>
                    ) : null}
                    {taken ? (
                      <Text style={styles.memberTaken}>v „{other?.name}“</Text>
                    ) : null}
                  </Pressable>
                )
              })}
            </ScrollView>

            {draft && draft.memberIds.length > 0 ? (
              <>
                <Text style={styles.label}>Hlavní obec</Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setMainPickerOpen(true)}
                  style={styles.pickerRow}
                >
                  <Ionicons name="star-outline" size={18} color={colors.inkMuted} />
                  <Text style={styles.pickerText}>
                    {nameOf.get(draft.mainId) ?? 'Vyberte obec'}
                  </Text>
                  <Ionicons name="chevron-down" size={18} color={colors.inkFaint} />
                </Pressable>
              </>
            ) : null}

            {error ? <Text style={styles.error}>{error}</Text> : null}

            <View style={styles.actions}>
              {draft?.id ? (
                <Button
                  label="Zrušit"
                  variant="danger"
                  size="sm"
                  loading={deleting}
                  onPress={() => {
                    const region = regions.find((row) => row.id === draft.id)
                    if (region) remove(region)
                  }}
                  style={styles.flexButton}
                />
              ) : null}
              <Button
                label="Zpět"
                variant="ghost"
                size="sm"
                disabled={saving || deleting}
                onPress={() => setDraft(null)}
                style={styles.flexButton}
              />
              <Button
                label={saving ? 'Ukládám…' : 'Uložit'}
                size="sm"
                loading={saving}
                disabled={deleting}
                onPress={() => void save()}
                style={styles.flexButton}
              />
            </View>
          </View>
        </View>
      </Modal>

      <PickerSheet
        visible={mainPickerOpen}
        title="Hlavní obec"
        subtitle="Obec, která mikroregion vede."
        options={memberOptions}
        selectedId={draft?.mainId ?? null}
        onSelect={(id) => {
          setDraft((current) => (current ? { ...current, mainId: id } : current))
          setMainPickerOpen(false)
        }}
        onClose={() => setMainPickerOpen(false)}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.md },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  headerText: { flex: 1 },
  cardTitle: { fontSize: fontSize.md, fontWeight: '800', color: colors.ink },
  description: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  list: { gap: spacing.sm },
  regionCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  regionName: { flex: 1, fontSize: fontSize.md, fontWeight: '800', color: colors.ink },
  iconButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  members: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: spacing.md },
  modalCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
    maxHeight: '92%',
  },
  modalTitle: { fontSize: fontSize.lg, fontWeight: '800', color: colors.ink },
  modalHint: { fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 17 },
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
  memberList: {
    maxHeight: 240,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceMuted,
  },
  memberRowTaken: { opacity: 0.5 },
  memberName: { flex: 1, fontSize: fontSize.sm, color: colors.ink },
  memberWarning: { fontSize: fontSize.xs, color: colors.warning },
  memberTaken: { fontSize: fontSize.xs, color: colors.inkMuted },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
  },
  pickerText: { flex: 1, fontSize: fontSize.sm, color: colors.ink },
  error: { fontSize: fontSize.sm, color: colors.danger },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  flexButton: { flex: 1 },
})
