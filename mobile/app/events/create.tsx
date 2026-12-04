import { useRouter } from 'expo-router'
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
import { inviteCoOrganizer } from '@/lib/events'
import { mapEvent, type RawEvent } from '@/lib/map'
import { useAuth } from '@/providers/auth'
import { colors } from '@/theme'

export default function CreateEventScreen() {
  const router = useRouter()
  const {
    user,
    profile,
    isSuperAdmin,
    administeredMunicipalityIds,
    creatableMunicipalityIds,
    volunteerPoolMunicipalityIds,
  } = useAuth()
  const [municipalityId, setMunicipalityId] = useState<string | null | undefined>(undefined)

  useEffect(() => {
    if (!user) return
    const home = profile?.municipality_id ?? null
    const chosen =
      home && creatableMunicipalityIds.includes(home)
        ? home
        : (creatableMunicipalityIds[0] ?? null)
    setMunicipalityId(chosen)
  }, [creatableMunicipalityIds, profile?.municipality_id, user])

  if (!user) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppHeader title="Vytvořit akci" onBack={() => router.back()} />
        <SignInPrompt
          icon="add-circle-outline"
          title="Přihlaste se"
          message="Akce mohou zakládat jen přihlášení pořadatelé."
        />
      </SafeAreaView>
    )
  }

  if (municipalityId === undefined) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppHeader title="Vytvořit akci" onBack={() => router.back()} />
        <LoadingView label="Načítám obce…" />
      </SafeAreaView>
    )
  }

  if (!municipalityId) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppHeader title="Vytvořit akci" onBack={() => router.back()} />
        <EmptyState
          title="Není kde akci založit"
          message="Nemáte obec, pro kterou byste mohli zakládat akce. Požádejte obec o roli organizátora."
          action={<Button label="Zpět" variant="secondary" onPress={() => router.back()} />}
        />
      </SafeAreaView>
    )
  }

  const runsAsObec = administeredMunicipalityIds.includes(municipalityId)
  const reachesPool = isSuperAdmin || volunteerPoolMunicipalityIds.includes(municipalityId)

  const submit = async (values: EventFormValues) => {
    try {
      const raw = await api.post<RawEvent>('/events', {
        title: values.title,
        description: values.description,
        dateTime: values.dateTimeIso,
        endDateTime: values.endDateTimeIso || undefined,
        locationText: values.location.label,
        lat: values.location.lat,
        lng: values.location.lng,
        accessibilityTags: values.accessibilityTags,
        capacity: values.capacity,
        registrationApprovalMode: values.registrationApprovalMode,
        organizer: Number(user.id),
        municipality: Number(municipalityId),
        categories: values.categoryIds.map(Number),
        image: values.imageId ? Number(values.imageId) : undefined,
        imagePositionX: 50,
        imagePositionY: 50,
        status: 'active',
        isPaid: values.isPaid,
        priceCents: values.isPaid ? values.priceCents : undefined,
        isVolunteering: values.isVolunteering,
        isDraft: values.isDraft,
      })
      const created = mapEvent(raw)

      if (!values.isDraft) {
        for (const organizationId of values.inviteOrganizationIds) {
          await inviteCoOrganizer(created.id, organizationId).catch(() => undefined)
        }
      }

      Alert.alert(
        values.isDraft ? 'Koncept uložen' : 'Akce vytvořena',
        values.isDraft
          ? 'Koncept vidíte jen vy. Přihlášky a pozvánky se otevřou až po zveřejnění.'
          : values.inviteOrganizationIds.length > 0
            ? 'Pozvánky ke spolupořádání jsme odeslali.'
            : 'Těšíme se na účastníky.',
      )
      router.replace(`/events/${created.id}`)
    } catch (cause) {
      Alert.alert(
        'Akci se nepodařilo vytvořit',
        cause instanceof Error ? cause.message : 'Zkontrolujte prosím vyplněné údaje.',
      )
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <AppHeader title="Vytvořit akci" onBack={() => router.back()} />
      <EventForm
        municipalityId={municipalityId}
        runsAsObec={runsAsObec}
        volunteeringMode={reachesPool ? 'set' : 'no-pool'}
        submitLabel="Zveřejnit akci"
        draftLabel="Uložit jako koncept"
        onSubmit={submit}
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
})
