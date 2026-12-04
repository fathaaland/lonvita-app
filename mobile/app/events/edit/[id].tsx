import { useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Alert, StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { AppHeader } from '@/components/AppHeader'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { EventForm, type EventFormValues } from '@/components/EventForm'
import { LoadingView } from '@/components/LoadingView'
import { SignInPrompt } from '@/components/SignInPrompt'
import { api } from '@/lib/api'
import {
  inviteCoOrganizer,
  loadManageableEvent,
  loadPendingCoOrganizers,
} from '@/lib/events'
import { useAuth } from '@/providers/auth'
import { colors, spacing } from '@/theme'
import type { EventRow, OrganizationRef } from '@/types'

export default function EditEventScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const {
    user,
    isSuperAdmin,
    administeredMunicipalityIds,
    volunteerPoolMunicipalityIds,
  } = useAuth()

  const [event, setEvent] = useState<EventRow | null>(null)
  const [pending, setPending] = useState<OrganizationRef[]>([])
  const [canEdit, setCanEdit] = useState(false)
  const [isAdminHere, setIsAdminHere] = useState(false)
  const [volunteeringMode, setVolunteeringMode] = useState<'set' | 'no-pool' | 'none'>('none')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!id || !user) return
    let active = true
    void (async () => {
      const loaded = await loadManageableEvent(id)
      if (!active) return
      if (!loaded) {
        setLoading(false)
        return
      }
      const userId = String(user.id)
      const adminHere =
        isSuperAdmin ||
        Boolean(
          loaded.municipality_id &&
            administeredMunicipalityIds.includes(loaded.municipality_id),
        )
      const neighbourAdmin = loaded.co_organizations.some(
        (organization) =>
          organization.type === 'municipality' &&
          Boolean(organization.municipality_id) &&
          organization.municipality_id !== loaded.municipality_id &&
          administeredMunicipalityIds.includes(organization.municipality_id!),
      )
      const reachesPool =
        isSuperAdmin ||
        adminHere ||
        Boolean(
          loaded.municipality_id &&
            volunteerPoolMunicipalityIds.includes(loaded.municipality_id),
        )
      const isCreator = isSuperAdmin || loaded.creator_for_viewer || loaded.organizer_id === userId

      setEvent(loaded)
      setIsAdminHere(adminHere)
      setVolunteeringMode(
        isCreator ? (reachesPool ? 'set' : 'no-pool') : 'none',
      )
      setCanEdit(
        loaded.status !== 'finished' &&
          (adminHere ||
            neighbourAdmin ||
            loaded.organizer_id === userId ||
            loaded.co_organizer_ids.includes(userId)),
      )
      setPending(await loadPendingCoOrganizers(id).catch(() => []))
      setLoading(false)
    })()
    return () => {
      active = false
    }
  }, [
    administeredMunicipalityIds,
    id,
    isSuperAdmin,
    user,
    volunteerPoolMunicipalityIds,
  ])

  if (!user) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppHeader title="Upravit akci" onBack={() => router.back()} />
        <SignInPrompt
          icon="create-outline"
          title="Přihlaste se"
          message="Akci mohou upravovat jen její pořadatelé a správci obce."
        />
      </SafeAreaView>
    )
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppHeader title="Upravit akci" onBack={() => router.back()} />
        <LoadingView label="Načítám akci…" />
      </SafeAreaView>
    )
  }

  if (!event || !canEdit) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppHeader title="Upravit akci" onBack={() => router.back()} />
        <EmptyState
          title={event ? 'Tuto akci nemůžete upravit' : 'Akce nebyla nalezena'}
          message={
            event?.status === 'finished'
              ? 'Akce už proběhla — upravovat ji nejde. Přihlášené a docházku spravovat můžete dál.'
              : event
                ? 'Upravovat ji může pořadatel nebo správce obce.'
                : 'Možná už byla zrušena nebo k ní nemáte přístup.'
          }
          action={<Button label="Zpět" variant="secondary" onPress={() => router.back()} />}
        />
      </SafeAreaView>
    )
  }

  const mayDraft = isSuperAdmin || event.organizer_id === String(user.id)

  const submit = async (values: EventFormValues) => {
    try {
      await api.patch(`/events/${event.id}`, {
        title: values.title,
        description: values.description,
        dateTime: values.dateTimeIso,
        endDateTime: values.endDateTimeIso,
        locationText: values.location.label,
        lat: values.location.lat,
        lng: values.location.lng,
        accessibilityTags: values.accessibilityTags,
        capacity: values.capacity,
        registrationApprovalMode: values.registrationApprovalMode,
        coOrganizations: values.coOrganizationIds.map(Number),
        categories: values.categoryIds.map(Number),
        ...(values.imageId ? { image: Number(values.imageId) } : {}),
        imagePositionX: 50,
        imagePositionY: 50,
        isPaid: values.isPaid,
        priceCents: values.isPaid ? values.priceCents : null,
        ...(volunteeringMode !== 'none' ? { isVolunteering: values.isVolunteering } : {}),
        ...(mayDraft ? { isDraft: values.isDraft } : {}),
      })

      if (!values.isDraft) {
        for (const organizationId of values.inviteOrganizationIds) {
          await inviteCoOrganizer(event.id, organizationId).catch(() => undefined)
        }
      }

      Alert.alert(
        values.isDraft && mayDraft ? 'Koncept uložen' : 'Akce upravena',
        values.isDraft && mayDraft
          ? 'Koncept vidíte jen vy.'
          : 'Pokud se změnilo něco, co účastníci vidí, dostanou upozornění.',
      )
      router.replace(`/events/${event.id}`)
    } catch (cause) {
      Alert.alert(
        'Změny se nepodařilo uložit',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <AppHeader title="Upravit akci" onBack={() => router.back()} />
      <EventForm
        initial={event}
        municipalityId={event.municipality_id ?? ''}
        runsAsObec={isAdminHere || event.organization?.type === 'municipality'}
        volunteeringMode={volunteeringMode}
        pendingCoOrganizations={pending}
        submitLabel={event.is_draft && mayDraft ? 'Zveřejnit akci' : 'Uložit změny'}
        draftLabel={mayDraft ? (event.is_draft ? 'Uložit koncept' : 'Vrátit do konceptu') : undefined}
        onSubmit={submit}
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background, paddingBottom: spacing.sm },
})
