import { Ionicons } from '@expo/vector-icons'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { AppHeader } from '@/components/AppHeader'
import { EmptyState } from '@/components/EmptyState'
import { EventForm } from '@/components/EventForm'
import { SignInPrompt } from '@/components/SignInPrompt'
import {
  approveImportCandidateWithEdits,
  getImportCandidate,
  type ImportCandidateRow,
} from '@/lib/admin'
import { formatTime } from '@/lib/format'
import {
  toDateInputValue,
  toTimeInputValue,
} from '@/lib/date-input'
import { UNLIMITED_CAPACITY } from '@/lib/event-constants'
import { useAuth } from '@/providers/auth'
import { colors, fontSize, radius, spacing } from '@/theme'
import type { EventRow } from '@/types'

/** The imported event as the form's starting values — an end on the same day goes into the
 * description, since the form keeps an end only for an event over several days. */
function prefillOf(candidate: ImportCandidateRow): EventRow {
  const startDate = toDateInputValue(candidate.starts_at)
  const endDate = candidate.ends_at ? toDateInputValue(candidate.ends_at) : ''
  const multiDay = Boolean(endDate) && endDate > startDate
  const sameDayEnd =
    candidate.ends_at && !multiDay ? `\n\nKonec akce v ${formatTime(candidate.ends_at)}.` : ''
  return {
    id: candidate.id,
    title: candidate.title,
    description: `${candidate.description ?? ''}${sameDayEnd}`.trim(),
    date_time: candidate.starts_at,
    end_date_time: candidate.ends_at ?? null,
    location_text: candidate.location_text ?? '',
    lat: candidate.lat,
    lng: candidate.lng,
    accessibility_tags: [],
    capacity: UNLIMITED_CAPACITY,
    registration_approval_mode: 'auto',
    category_ids: candidate.category_ids,
    image_url: null,
    image_position: { x: 0, y: 0 },
    municipality_id: candidate.municipality_id,
    organizer_id: undefined,
    co_organizer_ids: [],
    deletion_needs_consent: false,
    volunteering_locked: false,
    organization: candidate.organization_id
      ? ({ id: candidate.organization_id } as never)
      : null,
    co_organizations: [],
    is_paid: candidate.is_paid,
    price_cents: candidate.price_czk ?? null,
    is_volunteering: false,
    creator_for_viewer: false,
    status: 'active',
    is_draft: false,
  }
}

/** Editing an import candidate before taking it over — the web's "/import/[id]" page, native. */
export default function ImportCandidateEditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const { user, isSuperAdmin, administeredMunicipalityIds, volunteerPoolMunicipalityIds } = useAuth()

  const [candidate, setCandidate] = useState<ImportCandidateRow | null | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    if (!id) return
    setLoading(true)
    setError(null)
    try {
      const found = await getImportCandidate(id)
      setCandidate(found)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Kandidáta se nepodařilo načíst.')
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  if (!user) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppHeader title="Převzít akci" onBack={() => router.back()} />
        <SignInPrompt
          icon="person-add-outline"
          title="Přihlaste se"
          message="Akci z importu může převzít jen přihlášený organizátor nebo správce obce."
        />
      </SafeAreaView>
    )
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppHeader title="Převzít akci" onBack={() => router.back()} />
        <View style={styles.center}>
          <ActivityIndicator color={colors.purple} />
          <Text style={styles.muted}>Načítám akci k převzetí…</Text>
        </View>
      </SafeAreaView>
    )
  }

  if (!candidate) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppHeader title="Převzít akci" onBack={() => router.back()} />
        <EmptyState
          title="Akce k převzetí nenalezena"
          message="Možná o ní už bylo rozhodnuto."
          action={
            <Pressable
              accessibilityRole="button"
              onPress={() => router.back()}
              style={styles.retry}
            >
              <Text style={styles.retryText}>Zpět</Text>
            </Pressable>
          }
        />
      </SafeAreaView>
    )
  }

  const asOrganization = Boolean(candidate.organization_id)
  const canVolunteer =
    !asOrganization ||
    isSuperAdmin ||
    volunteerPoolMunicipalityIds.includes(candidate.municipality_id)

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <AppHeader title="Převzít akci" onBack={() => router.back()} />
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.sourceCard}>
          <Text style={styles.sourceTitle}>Přebíráte z importu</Text>
          <Text style={styles.sourceText}>
            {candidate.detail_url ? (
              <Text style={styles.sourceHost}>
                {new URL(candidate.detail_url).hostname.replace(/^www./, '')}
              </Text>
            ) : candidate.origin === 'text' ? (
              <Text>vložený text</Text>
            ) : (
              <Text>{candidate.origin_label ?? 'web'}</Text>
            )}
          </Text>
          {candidate.warnings.length > 0 ? (
            <View style={styles.warnings}>
              {candidate.warnings.map((warning) => (
                <Text key={warning} style={styles.warningText}>
                  {warning}
                </Text>
              ))}
            </View>
          ) : null}
          <Text style={styles.ownerText}>
            Akce se založí{asOrganization ? ' za vaši organizaci' : ' za obec'}{' '}
            {candidate.municipality_id}. Kontrolujte údaje a doplňte, co chybí.
          </Text>
        </View>

        <EventForm
          initial={prefillOf(candidate)}
          municipalityId={candidate.municipality_id}
          volunteeringMode={canVolunteer ? 'set' : 'no-pool'}
          runsAsObec={!asOrganization}
          submitLabel="Převzít akci"
          onSubmit={async (values) => {
            setSaving(true)
            try {
              const eventId = await approveImportCandidateWithEdits(id, {
                title: values.title,
                description: values.description,
                dateTime: values.dateTimeIso,
                endDateTime: values.endDateTimeIso,
                locationText: values.location.label,
                lat: values.location.lat,
                lng: values.location.lng,
                categoryIds: values.categoryIds.map(Number),
                capacity: values.capacity,
                registrationApprovalMode: values.registrationApprovalMode,
                accessibilityTags: values.accessibilityTags,
                imageId: values.imageId,
                imagePositionX: 0,
                imagePositionY: 0,
                isVolunteering: values.isVolunteering,
                isPaid: values.isPaid,
                priceCents: values.priceCents,
              })
              Alert.alert('Akce převzata', 'Akce je teď v Lonvitě.')
              router.replace(`/events/${eventId}`)
            } catch (cause) {
              Alert.alert(
                'Akci se nepodařilo převzít',
                cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
              )
            } finally {
              setSaving(false)
            }
          }}
        />
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  center: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl },
  muted: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 19 },
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl, gap: spacing.md },
  sourceCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  sourceTitle: { fontSize: fontSize.md, fontWeight: '800', color: colors.ink },
  sourceText: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  sourceHost: { fontWeight: '700', color: colors.purpleDark },
  warnings: { gap: 2, marginTop: spacing.xs },
  warningText: {
    fontSize: fontSize.xs,
    color: colors.warning,
    lineHeight: 17,
  },
  ownerText: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  retry: { marginTop: spacing.md },
  retryText: { fontSize: fontSize.sm, fontWeight: '700', color: colors.purpleDark },
})
