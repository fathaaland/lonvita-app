import DateTimePicker, {
  DateTimePickerEvent,
} from '@react-native-community/datetimepicker'
import { Ionicons } from '@expo/vector-icons'
import { Image } from 'expo-image'
import * as ImagePicker from 'expo-image-picker'
import { useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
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
import { PickerSheet } from '@/components/PickerSheet'
import { TextField } from '@/components/TextField'
import { mediaUrl, uploadFile } from '@/lib/api'
import {
  dateKeyFromPicker,
  datePickerValue,
  MULTI_DAY_END_MESSAGE,
  nextDateInputValue,
  pragueWallTimeToDate,
  timeFromPicker,
  timePickerValue,
  toDateInputValue,
  toTimeInputValue,
} from '@/lib/date-input'
import {
  ACCESSIBILITY_OPTIONS,
  isUnlimitedCapacity,
  UNLIMITED_CAPACITY,
} from '@/lib/event-constants'
import {
  loadCoOrganizerCandidates,
  searchLocations,
  type CoOrganizerCandidate,
  type GeocodeResult,
} from '@/lib/events'
import { loadCategories } from '@/lib/reference'
import { colors, fontSize, radius, spacing } from '@/theme'
import type { CategoryRow, EventRow, OrganizationRef } from '@/types'

export type EventLocation = { lat: number; lng: number; label: string }

export type EventFormValues = {
  title: string
  description: string
  dateTimeIso: string
  endDateTimeIso: string | null
  location: EventLocation
  accessibilityTags: string[]
  capacity: number
  registrationApprovalMode: 'auto' | 'manual'
  categoryIds: string[]
  imageId: string | null
  isVolunteering: boolean
  isPaid: boolean
  priceCents: number | null
  /** Co-organizations already on the event and still selected. */
  coOrganizationIds: string[]
  /** Newly picked organizations — invited after saving. */
  inviteOrganizationIds: string[]
  isDraft: boolean
}

type Props = {
  initial?: EventRow | null
  municipalityId: string
  /** "set": the creator may toggle volunteering; "no-pool": may only take it off; "none": locked. */
  volunteeringMode: 'set' | 'no-pool' | 'none'
  /** The event runs as its obec (created/edited by the obec's admin) — its own organization can't
   * also be invited as a co-organizer, exactly as on the web. */
  runsAsObec?: boolean
  pendingCoOrganizations?: OrganizationRef[]
  submitLabel: string
  draftLabel?: string
  onSubmit: (values: EventFormValues) => Promise<void>
}

export function EventForm({
  initial,
  municipalityId,
  volunteeringMode,
  runsAsObec = false,
  pendingCoOrganizations = [],
  submitLabel,
  draftLabel,
  onSubmit,
}: Props) {
  const [categories, setCategories] = useState<CategoryRow[]>([])
  const [title, setTitle] = useState(initial?.title ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [startDate, setStartDate] = useState(
    initial ? toDateInputValue(initial.date_time) : '',
  )
  const [startTime, setStartTime] = useState(
    initial ? toTimeInputValue(initial.date_time) : '',
  )
  const [endDate, setEndDate] = useState(
    initial?.end_date_time ? toDateInputValue(initial.end_date_time) : '',
  )
  const [endTime, setEndTime] = useState(
    initial?.end_date_time ? toTimeInputValue(initial.end_date_time) : '',
  )
  const [multiDay, setMultiDay] = useState(Boolean(initial?.end_date_time))
  const [capacity, setCapacity] = useState(String(initial?.capacity ?? 10))
  const [unlimited, setUnlimited] = useState(isUnlimitedCapacity(initial?.capacity ?? 0))
  const [approvalMode, setApprovalMode] = useState<'auto' | 'manual'>(
    initial?.registration_approval_mode ?? 'manual',
  )
  const [categoryIds, setCategoryIds] = useState<string[]>(initial?.category_ids ?? [])
  const [accessibilityTags, setAccessibilityTags] = useState<string[]>(
    initial?.accessibility_tags ?? [],
  )
  const [isVolunteering, setIsVolunteering] = useState(Boolean(initial?.is_volunteering))
  const [isPaid, setIsPaid] = useState(Boolean(initial?.is_paid))
  const [priceCzk, setPriceCzk] = useState(
    initial?.price_cents ? String(initial.price_cents / 100) : '',
  )

  const [location, setLocation] = useState<EventLocation | null>(
    initial?.lat != null && initial?.lng != null
      ? { lat: initial.lat, lng: initial.lng, label: initial.location_text }
      : null,
  )
  const [locationQuery, setLocationQuery] = useState(initial?.location_text ?? '')
  const [locationResults, setLocationResults] = useState<GeocodeResult[]>([])
  const [searchingLocation, setSearchingLocation] = useState(false)

  const [imageId, setImageId] = useState<string | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(
    mediaUrl(initial?.image_url ?? null),
  )
  const [uploadingImage, setUploadingImage] = useState(false)

  const savedCoOrganizations = useMemo(
    () => [...pendingCoOrganizations, ...(initial?.co_organizations ?? [])],
    [initial?.co_organizations, pendingCoOrganizations],
  )
  const savedCoOrganizationIds = useMemo(
    () => new Set((initial?.co_organizations ?? []).map((organization) => organization.id)),
    [initial?.co_organizations],
  )
  const pendingIds = useMemo(
    () => new Set(pendingCoOrganizations.map((organization) => organization.id)),
    [pendingCoOrganizations],
  )
  const [coOrganizations, setCoOrganizations] = useState<OrganizationRef[]>(savedCoOrganizations)
  const [candidates, setCandidates] = useState<CoOrganizerCandidate[]>([])
  const [pickerOpen, setPickerOpen] = useState(false)

  const [submitting, setSubmitting] = useState(false)
  const [draftSubmitting, setDraftSubmitting] = useState(false)

  const volunteeringLocked =
    volunteeringMode === 'none' || (volunteeringMode === 'no-pool' && !initial?.is_volunteering)
  const volunteeringKept = Boolean(initial?.volunteering_locked)

  useEffect(() => {
    void loadCategories()
      .then(setCategories)
      .catch(() => setCategories([]))
  }, [])

  useEffect(() => {
    if (!municipalityId) return
    let active = true
    void loadCoOrganizerCandidates(municipalityId, initial?.id)
      .then((rows) => {
        if (active) setCandidates(rows)
      })
      .catch(() => {
        if (active) setCandidates([])
      })
    return () => {
      active = false
    }
  }, [initial?.id, municipalityId])

  // Search the address through the server's Nominatim proxy, a keystroke pause at a time.
  useEffect(() => {
    const query = locationQuery.trim()
    if (query.length < 3 || (location && location.label === locationQuery)) {
      setLocationResults([])
      setSearchingLocation(false)
      return
    }
    let active = true
    const timer = setTimeout(() => {
      setSearchingLocation(true)
      void searchLocations(query)
        .then((results) => {
          if (active) setLocationResults(results)
        })
        .catch(() => {
          if (active) setLocationResults([])
        })
        .finally(() => {
          if (active) setSearchingLocation(false)
        })
    }, 450)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [location, locationQuery])

  const toggle = (list: string[], setList: (value: string[]) => void, value: string) => {
    setList(list.includes(value) ? list.filter((item) => item !== value) : [...list, value])
  }

  const changeLocationQuery = (value: string) => {
    setLocationQuery(value)
    if (location && value !== location.label) setLocation(null)
  }

  const pickImage = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [16, 10],
      quality: 0.8,
    })
    if (result.canceled || !result.assets[0]) return
    const asset = result.assets[0]
    setUploadingImage(true)
    try {
      const uploaded = await uploadFile<{ id: number }>(
        'media',
        {
          uri: asset.uri,
          name: asset.fileName ?? `akce-${Date.now()}.jpg`,
          type: asset.mimeType ?? 'image/jpeg',
        },
        { alt: title || 'Fotografie akce' },
      )
      setImageId(String(uploaded.id))
      setImagePreview(asset.uri)
    } catch (cause) {
      Alert.alert(
        'Fotografii se nepodařilo nahrát',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setUploadingImage(false)
    }
  }

  const toggleMultiDay = () => {
    setMultiDay((current) => {
      const next = !current
      if (next && !endDate && startDate) setEndDate(nextDateInputValue(startDate))
      return next
    })
  }

  const submit = async (asDraft: boolean) => {
    if (submitting || draftSubmitting) return
    const cleanTitle = title.trim()
    const cleanDescription = description.trim()
    if (cleanTitle.length < 3) {
      Alert.alert('Zkontrolujte název', 'Název musí mít alespoň 3 znaky.')
      return
    }
    if (cleanDescription.length < 10) {
      Alert.alert('Zkontrolujte popis', 'Popis musí mít alespoň 10 znaků.')
      return
    }
    if (!startDate || !startTime) {
      Alert.alert('Chybí termín', 'Vyberte datum a čas začátku akce.')
      return
    }
    if (multiDay && (!endDate || !endTime)) {
      Alert.alert('Chybí konec', 'Vyplňte datum a čas konce akce.')
      return
    }
    if (categoryIds.length === 0) {
      Alert.alert('Chybí kategorie', 'Vyberte alespoň jednu kategorii.')
      return
    }
    if (!location) {
      Alert.alert('Chybí místo', 'Vyhledejte a vyberte místo konání.')
      return
    }

    const capacityValue = unlimited ? UNLIMITED_CAPACITY : Number(capacity)
    if (!Number.isInteger(capacityValue) || capacityValue < 1) {
      Alert.alert('Zkontrolujte kapacitu', 'Kapacita musí být alespoň 1 místo.')
      return
    }

    const startsAt = pragueWallTimeToDate(startDate, startTime)
    const originalStart = initial
      ? pragueWallTimeToDate(toDateInputValue(initial.date_time), toTimeInputValue(initial.date_time))
      : null
    const startChanged = !originalStart || startsAt.getTime() !== originalStart.getTime()
    if (startChanged && startsAt.getTime() < Date.now()) {
      Alert.alert('Termín už proběhl', 'Akce nemůže začínat v minulosti.')
      return
    }
    if (multiDay && endDate <= startDate) {
      Alert.alert('Zkontrolujte konec', MULTI_DAY_END_MESSAGE)
      return
    }

    const price = isPaid ? Number(priceCzk) : null
    if (isPaid && (!Number.isFinite(price) || (price ?? 0) < 0)) {
      Alert.alert('Zkontrolujte cenu', 'Zadejte cenu v korunách.')
      return
    }

    const setBusy = asDraft ? setDraftSubmitting : setSubmitting
    setBusy(true)
    try {
      await onSubmit({
        title: cleanTitle,
        description: cleanDescription,
        dateTimeIso: startsAt.toISOString(),
        endDateTimeIso: multiDay ? pragueWallTimeToDate(endDate, endTime).toISOString() : null,
        location,
        accessibilityTags,
        capacity: capacityValue,
        registrationApprovalMode: approvalMode,
        categoryIds,
        imageId,
        isVolunteering,
        isPaid,
        priceCents: isPaid && price != null ? Math.round(price * 100) : null,
        coOrganizationIds: coOrganizations
          .filter((organization) => savedCoOrganizationIds.has(organization.id))
          .map((organization) => organization.id),
        inviteOrganizationIds: coOrganizations
          .filter(
            (organization) =>
              !savedCoOrganizationIds.has(organization.id) && !pendingIds.has(organization.id),
          )
          .map((organization) => organization.id),
        isDraft: asDraft,
      })
    } finally {
      setBusy(false)
    }
  }

  const coOrganizerOptions = useMemo(() => {
    const picked = new Set(coOrganizations.map((organization) => organization.id))
    return candidates
      .filter((candidate) => !picked.has(candidate.id))
      .filter((candidate) => candidate.id !== initial?.organization?.id)
      // The obec running the event can't co-organize it with itself.
      .filter(
        (candidate) =>
          !(runsAsObec && candidate.type === 'municipality' && candidate.municipality_id === municipalityId),
      )
      .map((candidate) => ({
        id: candidate.id,
        label: candidate.name,
        description:
          candidate.type === 'municipality' ? 'Obec' : 'Organizace nebo pořadatel',
      }))
  }, [
    candidates,
    coOrganizations,
    initial?.organization?.id,
    municipalityId,
    runsAsObec,
  ])

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.section}>
        <Text style={styles.label}>Fotografie</Text>
        {imagePreview ? (
          <View style={styles.imageWrap}>
            <Image source={{ uri: imagePreview }} style={styles.image} contentFit="cover" />
            <Pressable
              accessibilityRole="button"
              onPress={() => void pickImage()}
              disabled={uploadingImage}
              style={styles.imageChange}
            >
              <Ionicons name="camera-outline" size={16} color={colors.purpleDark} />
              <Text style={styles.imageChangeText}>
                {uploadingImage ? 'Nahrávám…' : 'Změnit fotografii'}
              </Text>
            </Pressable>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() => void pickImage()}
            disabled={uploadingImage}
            style={styles.imageEmpty}
          >
            {uploadingImage ? (
              <ActivityIndicator color={colors.purple} />
            ) : (
              <Ionicons name="image-outline" size={30} color={colors.inkMuted} />
            )}
            <Text style={styles.imageEmptyText}>
              {uploadingImage ? 'Nahrávám…' : 'Nahrát fotografii'}
            </Text>
          </Pressable>
        )}
      </View>

      <TextField
        label="Název akce *"
        value={title}
        onChangeText={setTitle}
        placeholder="Např. Sousedské posezení na zahradě"
        maxLength={120}
      />

      <View style={styles.section}>
        <Text style={styles.label}>Kategorie *</Text>
        <View style={styles.wrap}>
          {categories.map((category) => {
            const active = categoryIds.includes(category.id)
            return (
              <Pressable
                key={category.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => toggle(categoryIds, setCategoryIds, category.id)}
                style={[styles.chipButton, active && styles.chipButtonActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {category.name}
                </Text>
              </Pressable>
            )
          })}
        </View>
      </View>

      <TextField
        label="Popis *"
        value={description}
        onChangeText={setDescription}
        placeholder="O čem akce je, pro koho, co si vzít s sebou…"
        multiline
        numberOfLines={6}
        style={styles.textarea}
        maxLength={2000}
      />

      <View style={styles.row}>
        <View style={styles.half}>
          <DateTimeField
            label={multiDay ? 'Datum začátku *' : 'Datum *'}
            mode="date"
            value={startDate}
            onChange={(value) => {
              setStartDate(value)
              if (multiDay && endDate && endDate <= value) setEndDate(nextDateInputValue(value))
            }}
            minimumDate={initial ? undefined : new Date()}
          />
        </View>
        <View style={styles.half}>
          <DateTimeField
            label={multiDay ? 'Čas začátku *' : 'Čas *'}
            mode="time"
            value={startTime}
            onChange={setStartTime}
          />
        </View>
      </View>

      <CheckRow label="Akce trvá víc dní." checked={multiDay} onPress={toggleMultiDay} />

      {multiDay ? (
        <View style={styles.row}>
          <View style={styles.half}>
            <DateTimeField
              label="Datum konce *"
              mode="date"
              value={endDate}
              onChange={setEndDate}
              minimumDate={startDate ? datePickerValue(nextDateInputValue(startDate)) : undefined}
            />
          </View>
          <View style={styles.half}>
            <DateTimeField
              label="Čas konce *"
              mode="time"
              value={endTime}
              onChange={setEndTime}
            />
          </View>
        </View>
      ) : null}

      <View style={styles.section}>
        <Text style={styles.label}>Místo konání *</Text>
        <View style={styles.searchRow}>
          <Ionicons name="search-outline" size={18} color={colors.inkMuted} />
          <TextInput
            value={locationQuery}
            onChangeText={changeLocationQuery}
            placeholder="Hledat adresu nebo místo"
            placeholderTextColor={colors.inkFaint}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.searchInput}
          />
          {searchingLocation ? <ActivityIndicator size="small" color={colors.purple} /> : null}
        </View>
        {location ? (
          <View style={styles.locationPicked}>
            <Ionicons name="location" size={18} color={colors.success} />
            <Text style={styles.locationPickedText}>{location.label}</Text>
          </View>
        ) : null}
        {locationResults.length > 0 ? (
          <View style={styles.results}>
            {locationResults.map((result) => (
              <Pressable
                key={`${result.lat},${result.lng},${result.label}`}
                accessibilityRole="button"
                onPress={() => {
                  setLocation(result)
                  setLocationQuery(result.label)
                  setLocationResults([])
                }}
                style={styles.resultRow}
              >
                <Ionicons name="pin-outline" size={17} color={colors.purpleDark} />
                <Text style={styles.resultText}>{result.label}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>

      <View style={styles.section}>
        <Text style={styles.label}>Přístupnost místa</Text>
        {ACCESSIBILITY_OPTIONS.map((option) => (
          <CheckRow
            key={option.value}
            label={option.label}
            checked={accessibilityTags.includes(option.value)}
            onPress={() => toggle(accessibilityTags, setAccessibilityTags, option.value)}
          />
        ))}
      </View>

      <View style={styles.section}>
        <Text style={styles.label}>Kapacita *</Text>
        <TextInput
          value={unlimited ? '' : capacity}
          onChangeText={setCapacity}
          placeholder={unlimited ? 'Neomezená' : '10'}
          placeholderTextColor={colors.inkFaint}
          keyboardType="number-pad"
          editable={!unlimited}
          style={[styles.input, unlimited && styles.inputDisabled]}
        />
        <CheckRow
          label="Neomezená kapacita."
          checked={unlimited}
          onPress={() => setUnlimited((current) => !current)}
        />
        {unlimited ? (
          <Text style={styles.hint}>
            U akce bez omezení kapacity se nevyplňuje docházka — po akci jen ohodnotíte
            dobrovolníky.
          </Text>
        ) : null}
      </View>

      <View style={styles.section}>
        <Text style={styles.label}>Přihlašování účastníků</Text>
        <View style={styles.row}>
          <ModeButton
            label="S potvrzením organizátora"
            active={approvalMode === 'manual'}
            onPress={() => setApprovalMode('manual')}
          />
          <ModeButton
            label="Bez schvalování"
            active={approvalMode === 'auto'}
            onPress={() => setApprovalMode('auto')}
          />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.label}>Spolupořadatelé (nepovinné)</Text>
        <Text style={styles.hint}>
          Pozvaná organizace se stane spolupořadatelem, až pozvánku přijme. Pak má k akci stejná
          práva jako vy.
        </Text>
        {coOrganizations.length > 0 ? (
          <View style={styles.wrap}>
            {coOrganizations.map((organization) => {
              const pending = pendingIds.has(organization.id)
              return (
                <View key={organization.id} style={styles.coChip}>
                  <Text style={styles.coChipText}>{organization.name}</Text>
                  {pending ? <Text style={styles.coChipPending}>čeká</Text> : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Odebrat ${organization.name}`}
                    hitSlop={8}
                    onPress={() =>
                      setCoOrganizations((current) =>
                        current.filter((item) => item.id !== organization.id),
                      )
                    }
                  >
                    <Ionicons name="close" size={15} color={colors.inkMuted} />
                  </Pressable>
                </View>
              )
            })}
          </View>
        ) : null}
        <Button
          label="Pozvat spolupořadatele"
          variant="ghost"
          size="sm"
          icon="person-add-outline"
          onPress={() => setPickerOpen(true)}
          disabled={coOrganizerOptions.length === 0}
        />
      </View>

      {volunteeringKept ? (
        <Text style={styles.hint}>
          Dobrovolnická aktivita — přihlásil se už dobrovolník, takže označení zůstává.
        </Text>
      ) : (
        <CheckRow
          label={
            volunteeringMode === 'set'
              ? 'Tohle je dobrovolnická aktivita.'
              : volunteeringMode === 'no-pool'
                ? volunteeringLocked
                  ? 'Dobrovolníky může hledat jen organizátor s přístupem k poolu dobrovolníků.'
                  : 'Dobrovolnická aktivita — příznak můžete jen odebrat.'
                : isVolunteering
                  ? 'Dobrovolnická aktivita — příznak spravuje ten, kdo akci založil.'
                  : 'Příznak Dobrovolnictví může přidat jen ten, kdo akci založil.'
          }
          checked={isVolunteering}
          disabled={volunteeringLocked}
          onPress={() => setIsVolunteering((current) => !current)}
        />
      )}

      <CheckRow
        label="Placená akce."
        checked={isPaid}
        onPress={() => setIsPaid((current) => !current)}
      />
      {isPaid ? (
        <View style={styles.section}>
          <Text style={styles.label}>Cena (Kč) *</Text>
          <TextInput
            value={priceCzk}
            onChangeText={setPriceCzk}
            keyboardType="number-pad"
            placeholder="0"
            placeholderTextColor={colors.inkFaint}
            style={styles.input}
          />
          <Text style={styles.hint}>
            Platbu si s účastníky domlouváte sami mimo aplikaci — Lonvita platby nezpracovává.
          </Text>
        </View>
      ) : null}

      <Button
        label={submitLabel}
        onPress={() => void submit(false)}
        loading={submitting}
        disabled={submitting || draftSubmitting || uploadingImage}
      />
      {draftLabel ? (
        <View style={styles.draftBox}>
          <Button
            label={draftLabel}
            variant="ghost"
            onPress={() => void submit(true)}
            loading={draftSubmitting}
            disabled={submitting || draftSubmitting || uploadingImage}
          />
          <Text style={styles.draftHint}>
            Koncept vidíte jen vy. Přihlášky a pozvánky se otevřou až po zveřejnění.
          </Text>
        </View>
      ) : null}

      <PickerSheet
        visible={pickerOpen}
        title="Pozvat spolupořadatele"
        subtitle="Organizace z vaší obce a okolních obcí mikroregionu."
        options={coOrganizerOptions}
        selectedId={null}
        onClose={() => setPickerOpen(false)}
        onSelect={(id) => {
          const candidate = candidates.find((item) => item.id === id)
          if (candidate) {
            setCoOrganizations((current) => [...current, candidate])
          }
          setPickerOpen(false)
        }}
        searchPlaceholder="Hledat organizaci…"
      />
    </ScrollView>
  )
}

function DateTimeField({
  label,
  mode,
  value,
  onChange,
  minimumDate,
}: {
  label: string
  mode: 'date' | 'time'
  value: string
  onChange: (value: string) => void
  minimumDate?: Date
}) {
  const [open, setOpen] = useState(false)
  const pickerValue =
    mode === 'date' ? datePickerValue(value || toDateInputValue()) : timePickerValue(value || '18:00')

  const handleChange = (event: DateTimePickerEvent, selected?: Date) => {
    if (Platform.OS === 'android') setOpen(false)
    if (event.type === 'dismissed' || !selected) return
    onChange(mode === 'date' ? dateKeyFromPicker(selected) : timeFromPicker(selected))
  }

  return (
    <View style={styles.section}>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => setOpen(true)}
        style={styles.pickerButton}
      >
        <Ionicons
          name={mode === 'date' ? 'calendar-outline' : 'time-outline'}
          size={18}
          color={colors.purpleDark}
        />
        <Text style={[styles.pickerText, !value && styles.pickerPlaceholder]}>
          {value || (mode === 'date' ? 'Vyberte datum' : 'Vyberte čas')}
        </Text>
      </Pressable>

      {open && Platform.OS === 'android' ? (
        <DateTimePicker
          value={pickerValue}
          mode={mode}
          display="default"
          minimumDate={mode === 'date' ? minimumDate : undefined}
          onChange={handleChange}
          locale="cs-CZ"
        />
      ) : null}

      {open && Platform.OS === 'ios' ? (
        <Modal transparent animationType="fade" onRequestClose={() => setOpen(false)}>
          <View style={styles.modalOverlay}>
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>{label}</Text>
              <DateTimePicker
                value={pickerValue}
                mode={mode}
                display="spinner"
                minimumDate={mode === 'date' ? minimumDate : undefined}
                onChange={handleChange}
                locale="cs-CZ"
                themeVariant="light"
              />
              <Button label="Hotovo" onPress={() => setOpen(false)} />
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  )
}

function CheckRow({
  label,
  checked,
  onPress,
  disabled = false,
}: {
  label: string
  checked: boolean
  onPress: () => void
  disabled?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.checkRow, disabled && styles.checkRowDisabled]}
    >
      <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
        {checked ? <Ionicons name="checkmark" size={15} color="#FFFFFF" /> : null}
      </View>
      <Text style={styles.checkLabel}>{label}</Text>
    </Pressable>
  )
}

function ModeButton({
  label,
  active,
  onPress,
}: {
  label: string
  active: boolean
  onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.modeButton, active && styles.modeButtonActive]}
    >
      <Text style={[styles.modeText, active && styles.modeTextActive]}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.lg,
    paddingBottom: spacing.xxxl,
    gap: spacing.lg,
  },
  section: { gap: spacing.sm },
  label: { fontSize: fontSize.sm, fontWeight: '700', color: colors.inkMuted },
  hint: { fontSize: fontSize.xs, color: colors.inkFaint, lineHeight: 18 },
  textarea: { minHeight: 130, textAlignVertical: 'top' },
  row: { flexDirection: 'row', gap: spacing.md },
  half: { flex: 1 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chipButton: {
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  chipButtonActive: { backgroundColor: colors.purple, borderColor: colors.purple },
  chipText: { fontSize: fontSize.sm, fontWeight: '600', color: colors.ink },
  chipTextActive: { color: '#FFFFFF', fontWeight: '700' },
  imageWrap: { gap: spacing.sm },
  image: { width: '100%', aspectRatio: 16 / 10, borderRadius: radius.lg },
  imageChange: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.sm,
  },
  imageChangeText: { fontSize: fontSize.sm, fontWeight: '700', color: colors.purpleDark },
  imageEmpty: {
    width: '100%',
    aspectRatio: 16 / 10,
    borderRadius: radius.lg,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  imageEmptyText: { fontSize: fontSize.sm, fontWeight: '600', color: colors.inkMuted },
  input: {
    minHeight: 52,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    fontSize: fontSize.md,
    color: colors.ink,
  },
  inputDisabled: { backgroundColor: colors.sandPale, color: colors.inkFaint },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    minHeight: 52,
  },
  searchInput: { flex: 1, fontSize: fontSize.md, color: colors.ink, paddingVertical: spacing.sm },
  locationPicked: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.successPale,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  locationPickedText: { flex: 1, fontSize: fontSize.sm, color: colors.success, lineHeight: 20 },
  results: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  resultText: { flex: 1, fontSize: fontSize.sm, color: colors.ink, lineHeight: 20 },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingVertical: spacing.xs,
  },
  checkRowDisabled: { opacity: 0.6 },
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
  checkLabel: { flex: 1, fontSize: fontSize.sm, color: colors.ink, lineHeight: 22 },
  modeButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.sm,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  modeButtonActive: { backgroundColor: colors.purple, borderColor: colors.purple },
  modeText: {
    fontSize: fontSize.xs,
    fontWeight: '600',
    color: colors.ink,
    textAlign: 'center',
  },
  modeTextActive: { color: '#FFFFFF', fontWeight: '700' },
  pickerButton: {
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
  pickerText: { fontSize: fontSize.md, color: colors.ink },
  pickerPlaceholder: { color: colors.inkFaint },
  coChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.purplePale,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  coChipText: { fontSize: fontSize.sm, fontWeight: '600', color: colors.purpleDark },
  coChipPending: { fontSize: fontSize.xs, color: colors.inkMuted },
  draftBox: { gap: spacing.sm },
  draftHint: {
    fontSize: fontSize.xs,
    color: colors.inkFaint,
    textAlign: 'center',
    lineHeight: 18,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  modalTitle: { fontSize: fontSize.lg, fontWeight: '800', color: colors.ink },
})
