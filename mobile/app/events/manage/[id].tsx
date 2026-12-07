import { Ionicons } from '@expo/vector-icons'
import { File, Paths } from 'expo-file-system'
import { Image } from 'expo-image'
import * as Sharing from 'expo-sharing'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { useCallback, useMemo, useState } from 'react'
import {
  Alert,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { AppHeader } from '@/components/AppHeader'
import { Button } from '@/components/Button'
import { Chip } from '@/components/Chip'
import { EmptyState } from '@/components/EmptyState'
import { LoadingView } from '@/components/LoadingView'
import { SignInPrompt } from '@/components/SignInPrompt'
import { api } from '@/lib/api'
import {
  canCancelEvent,
  EVENT_CANCELLATION_CUTOFF_HOURS,
  hasEventEnded,
  isUnlimitedCapacity,
} from '@/lib/event-constants'
import {
  decideVolunteerInvitation,
  loadManageableEvent,
  loadManageRegistrations,
  loadPendingVolunteerInvitations,
  loadSmsPreview,
  loadVolunteerOffers,
  loadVolunteerRatings,
  rateVolunteer,
  sendEventMessage,
  withdrawVolunteerInvitation,
  type ManageRegistration,
  type PendingVolunteerInvitation,
  type SmsPreview,
  type VolunteerOffer,
  type VolunteerRating,
} from '@/lib/events'
import { renderRegistrationsCsv } from '@/lib/events'
import { formatLongDate, formatTimeRange } from '@/lib/format'
import { useAuth } from '@/providers/auth'
import { colors, fontSize, radius, spacing } from '@/theme'
import type { EventRow } from '@/types'

type AttendanceStatus = ManageRegistration['attendance_status']

const STATUS: Record<
  ManageRegistration['status'],
  { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }
> = {
  pending: { label: 'Čeká na schválení', tone: 'warning' },
  approved: { label: 'Schválen', tone: 'success' },
  rejected: { label: 'Zamítnut', tone: 'danger' },
  cancelled: { label: 'Zrušeno', tone: 'neutral' },
}

const ATTENDANCE: { value: Exclude<AttendanceStatus, 'not_marked'>; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { value: 'attended', label: 'Přišel/a', icon: 'checkmark-circle-outline' },
  { value: 'no_show', label: 'Nedorazil/a', icon: 'close-circle-outline' },
  { value: 'excused', label: 'Omluven/a', icon: 'calendar-outline' },
]

export default function ManageEventScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const { user, administeredMunicipalityIds } = useAuth()

  const [event, setEvent] = useState<EventRow | null>(null)
  const [registrations, setRegistrations] = useState<ManageRegistration[]>([])
  const [offers, setOffers] = useState<VolunteerOffer[]>([])
  const [invited, setInvited] = useState<PendingVolunteerInvitation[]>([])
  const [volunteerRatings, setVolunteerRatings] = useState<Map<string, VolunteerRating>>(new Map())
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [busyOfferId, setBusyOfferId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Record<string, AttendanceStatus>>({})
  const [savingAttendance, setSavingAttendance] = useState(false)
  const [messageOpen, setMessageOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [sendingMessage, setSendingMessage] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [smsPreview, setSmsPreview] = useState<SmsPreview | null>(null)

  const load = useCallback(
    async (mode: 'initial' | 'refresh' = 'initial') => {
      if (!id || !user) return
      if (mode === 'refresh') setRefreshing(true)
      setError(null)
      try {
        const [loadedEvent, rows, loadedOffers, loadedInvitations, loadedRatings] =
          await Promise.all([
            loadManageableEvent(id),
            loadManageRegistrations(id),
            loadVolunteerOffers(id).catch(() => [] as VolunteerOffer[]),
            loadPendingVolunteerInvitations(id).catch(
              () => [] as PendingVolunteerInvitation[],
            ),
            loadVolunteerRatings(id).catch(() => new Map<string, VolunteerRating>()),
          ])
        setEvent(loadedEvent)
        setRegistrations(rows)
        setOffers(loadedOffers)
        setInvited(loadedInvitations)
        setVolunteerRatings(loadedRatings)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Přihlášení se nepodařilo načíst.')
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [id, user],
  )

  useFocusEffect(
    useCallback(() => {
      void load()
    }, [load]),
  )

  const isCreator = Boolean(event?.creator_for_viewer)
  const isAdminHere = Boolean(
    event?.municipality_id && administeredMunicipalityIds.includes(event.municipality_id),
  )
  const canManage =
    isCreator ||
    isAdminHere ||
    Boolean(user && event?.organizer_id === String(user.id)) ||
    Boolean(user && event?.co_organizer_ids.includes(String(user.id)))
  const started = Boolean(event && new Date(event.date_time).getTime() < Date.now())
  const ended = Boolean(event && hasEventEnded(event.date_time, event.end_date_time))
  const unlimited = Boolean(event && isUnlimitedCapacity(event.capacity))

  const counts = useMemo(() => {
    const approved = registrations.filter((row) => row.status === 'approved')
    return {
      approved: approved.length,
      pending: registrations.filter((row) => row.status === 'pending').length,
      volunteers: approved.filter((row) => row.role === 'volunteer').length,
      unmarked: approved.filter((row) => row.attendance_status === 'not_marked').length,
    }
  }, [registrations])

  const changeStatus = (registration: ManageRegistration, status: 'approved' | 'rejected' | 'cancelled') => {
    const copy = {
      approved: {
        title: `Schválit ${registration.full_name}?`,
        description: 'Účastník se dozví, že na akci má místo.',
        action: 'Schválit',
        after: 'Přihláška schválena.',
      },
      rejected: {
        title:
          registration.status === 'pending'
            ? `Zamítnout přihlášku ${registration.full_name}?`
            : `Odebrat ${registration.full_name} z akce?`,
        description: 'Uvolní se místo a účastník dostane zprávu. Sám se znovu přihlásit nepůjde, dokud mu to nepovolíte.',
        action: registration.status === 'pending' ? 'Zamítnout' : 'Odebrat',
        after: 'Změna uložena.',
      },
      cancelled: {
        title: `Povolit znovu ${registration.full_name}?`,
        description: 'Účastník se bude moci znovu přihlásit nebo nabídnout pomoc.',
        action: 'Povolit',
        after: 'Účastník se může znovu přihlásit.',
      },
    }[status]

    Alert.alert(copy.title, copy.description, [
      { text: 'Zpět', style: 'cancel' },
      {
        text: copy.action,
        style: status === 'approved' ? 'default' : 'destructive',
        onPress: () => {
          void (async () => {
            setBusyId(registration.id)
            try {
              await api.patch(`/registrations/${registration.id}`, { status })
              Alert.alert(copy.after)
              await load()
            } catch (cause) {
              Alert.alert(
                'Změnu se nepodařilo uložit',
                cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
              )
            } finally {
              setBusyId(null)
            }
          })()
        },
      },
    ])
  }

  const pickAttendance = (registration: ManageRegistration, status: AttendanceStatus) => {
    setDraft((current) => {
      const next = { ...current }
      if (next[registration.id] === status) delete next[registration.id]
      else next[registration.id] = status
      return next
    })
  }

  const confirmAttendance = () => {
    const changes = Object.entries(draft)
    if (changes.length === 0) return
    Alert.alert(
      'Potvrdit docházku?',
      'Potvrzenou docházku už nejde změnit. Kdo přišel, dostane žádost o ohodnocení akce.',
      [
        { text: 'Zpět', style: 'cancel' },
        {
          text: 'Potvrdit natrvalo',
          onPress: () => {
            void (async () => {
              setSavingAttendance(true)
              const results = await Promise.allSettled(
                changes.map(([registrationId, status]) =>
                  api.patch(`/registrations/${registrationId}`, { attendanceStatus: status }),
                ),
              )
              setSavingAttendance(false)
              const failed = changes.filter(
                (_, index) => results[index]?.status === 'rejected',
              )
              setDraft(Object.fromEntries(failed))
              await load()
              if (failed.length > 0) {
                Alert.alert(
                  'Docházku se nepodařilo uložit',
                  `Nepodařilo se uložit ${failed.length} záznamů. Zkuste to znovu.`,
                )
              }
            })()
          },
        },
      ],
    )
  }

  const decideOffer = (offer: VolunteerOffer, accept: boolean) => {
    Alert.alert(
      accept ? `Přijmout nabídku – ${offer.full_name}?` : `Odmítnout nabídku – ${offer.full_name}?`,
      accept
        ? 'Dobrovolník bude na akci pomáhat a dozví se to. Rozhodnutí nejde vrátit.'
        : 'Dobrovolník se dozví, že jeho nabídku pomoci odmítáte. Rozhodnutí nejde vrátit.',
      [
        { text: 'Zpět', style: 'cancel' },
        {
          text: accept ? 'Přijmout' : 'Odmítnout',
          style: accept ? 'default' : 'destructive',
          onPress: () => {
            void (async () => {
              setBusyOfferId(offer.id)
              try {
                await decideVolunteerInvitation(offer.id, accept)
                Alert.alert(
                  accept ? 'Nabídka přijata' : 'Nabídka odmítnuta',
                  accept ? `${offer.full_name} pomůže na akci.` : undefined,
                )
                await load()
              } catch (cause) {
                Alert.alert(
                  'Rozhodnutí se nepodařilo uložit',
                  cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
                )
              } finally {
                setBusyOfferId(null)
              }
            })()
          },
        },
      ],
    )
  }

  const withdrawInvite = (invitation: PendingVolunteerInvitation) => {
    Alert.alert(
      `Stáhnout pozvánku – ${invitation.full_name}?`,
      'Pozvánka přestane platit a dobrovolník se to dozví. Pozvat ho můžete později znovu.',
      [
        { text: 'Zpět', style: 'cancel' },
        {
          text: 'Stáhnout pozvánku',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusyOfferId(invitation.id)
              try {
                await withdrawVolunteerInvitation(invitation.id)
                Alert.alert('Pozvánka stažena', `Pozvánka pro ${invitation.full_name} už neplatí.`)
                await load()
              } catch (cause) {
                Alert.alert(
                  'Pozvánku se nepodařilo stáhnout',
                  cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
                )
              } finally {
                setBusyOfferId(null)
              }
            })()
          },
        },
      ],
    )
  }

  const sendMessage = async () => {
    const text = message.trim()
    if (text.length < 3) {
      Alert.alert('Napište zprávu', 'Zpráva musí mít alespoň 3 znaky.')
      return
    }
    setSendingMessage(true)
    try {
      const recipients = await sendEventMessage(id!, text)
      setMessageOpen(false)
      setMessage('')
      Alert.alert('Zpráva odeslána', `Dostali ji ${recipients} přihlášení.`)
    } catch (cause) {
      Alert.alert(
        'Zprávu se nepodařilo odeslat',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setSendingMessage(false)
    }
  }

  const cancelEvent = async () => {
    if (!event) return
    setSmsPreview(null)
    try {
      const preview = await loadSmsPreview(event.id)
      setSmsPreview(preview)
    } catch {
      setSmsPreview({ sms: false })
    }

    const smsLine =
      smsPreview?.sms
        ? `Pošle se ${smsPreview.texted ?? 0} SMS z ${smsPreview.wanted ?? 0} přihlášených, kteří si ji vybrali.${
            smsPreview.remaining != null
              ? ` Zbývá v kvótě obce ${smsPreview.remaining} SMS.`
              : ''
          }`
        : 'Pro tuto akci se SMS neodesílá.'

    Alert.alert(
      `Zrušit akci „${event.title}“?`,
      `${smsLine}\nVšichni přihlášení dostanou upozornění a akce zmizí z přehledu. Zrušení nejde vrátit zpět.`,
      [
        { text: 'Ponechat akci', style: 'cancel' },
        {
          text: 'Zrušit akci',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setCancelling(true)
              try {
                await api.patch(`/events/${event.id}`, {
                  deletedAt: new Date().toISOString(),
                  status: 'cancelled',
                })
                Alert.alert('Akce zrušena', 'Přihlášení účastníci dostanou upozornění.')
                router.replace('/(tabs)/my-events')
              } catch (cause) {
                Alert.alert(
                  'Akci se nepodařilo zrušit',
                  cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
                )
              } finally {
                setCancelling(false)
              }
            })()
          },
        },
      ],
    )
  }

  const exportRegistrations = async () => {
    if (!event || registrations.length === 0) return
    setExporting(true)
    try {
      const csv = renderRegistrationsCsv(registrations)
      const safeTitle = event.title.replace(/[^a-z0-9áčďéěíňóřšťúůýž]/gi, '_').slice(0, 40)
      const fileName = `prihlaseni-${safeTitle}-${event.id}.csv`
      const file = new File(Paths.cache, fileName)
      const encoder = new TextEncoder()
      const writable = file.writableStream()
      const writer = writable.getWriter()
      await writer.write(encoder.encode(csv))
      await writer.close()
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, {
          mimeType: 'text/csv',
          dialogTitle: 'Přihlášení na akci',
          UTI: 'public.comma-separated-values-text',
        })
      } else {
        Alert.alert('Soubor připraven', `Uložen jako ${file.uri}`)
      }
    } catch (cause) {
      Alert.alert(
        'Export se nepodařil',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setExporting(false)
    }
  }

  if (!user) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppHeader title="Přihlášení" onBack={() => router.back()} />
        <SignInPrompt
          icon="people-outline"
          title="Přihlaste se"
          message="Přihlášené na akci vidí jen její pořadatelé a správci obce."
        />
      </SafeAreaView>
    )
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppHeader title="Přihlášení" onBack={() => router.back()} />
        <LoadingView label="Načítám přihlášené…" />
      </SafeAreaView>
    )
  }

  if (!event || !canManage) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppHeader title="Přihlášení" onBack={() => router.back()} />
        <EmptyState
          title={event ? 'Přihlášené nemůžete spravovat' : 'Akce nebyla nalezena'}
          message={event ? 'Správa přihlášených patří pořadateli akce a správci obce.' : undefined}
          action={<Button label="Zpět" variant="secondary" onPress={() => router.back()} />}
        />
      </SafeAreaView>
    )
  }

  const hasApproved = counts.approved > 0
  const changeCount = Object.keys(draft).length
  const canCancel = canManage && !event.deletion_needs_consent && canCancelEvent(event.date_time)

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <AppHeader title="Přihlášení" onBack={() => router.back()} />
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void load('refresh')}
            tintColor={colors.purple}
          />
        }
      >
        <View style={styles.eventCard}>
          <Text style={styles.eventTitle}>{event.title}</Text>
          <Text style={styles.eventMeta}>
            {formatLongDate(event.date_time)} · {formatTimeRange(event.date_time, event.end_date_time)}
          </Text>
          <Text style={styles.eventMeta}>{event.location_text}</Text>
          <View style={styles.rowWrap}>
            <Chip label={`${registrations.length} přihlášených`} tone="purple" />
            {counts.pending > 0 ? <Chip label={`${counts.pending} čeká`} tone="warning" /> : null}
            {counts.volunteers > 0 ? <Chip label={`${counts.volunteers} dobrovolníků`} tone="success" /> : null}
            {event.is_draft ? <Chip label="Koncept" tone="neutral" /> : null}
            {ended ? <Chip label="Proběhlo" tone="neutral" /> : null}
          </View>

          <View style={styles.actionRow}>
            {!ended && (registrations.some((row) => row.status === 'pending' || row.status === 'approved')) ? (
              <Button
                label="Poslat zprávu"
                size="sm"
                variant="secondary"
                icon="chatbubble-outline"
                onPress={() => setMessageOpen(true)}
                style={styles.actionButton}
              />
            ) : null}
            {event.status !== 'finished' ? (
              <Button
                label="Upravit"
                size="sm"
                variant="ghost"
                icon="create-outline"
                onPress={() => router.push(`/events/edit/${event.id}`)}
                style={styles.actionButton}
              />
            ) : null}
            <Button
              label="Detail"
              size="sm"
              variant="ghost"
              icon="open-outline"
              onPress={() => router.push(`/events/${event.id}`)}
              style={styles.actionButton}
            />
            {registrations.length > 0 ? (
              <Button
                label="Export přihlášených"
                size="sm"
                variant="ghost"
                icon="download-outline"
                loading={exporting}
                disabled={exporting}
                onPress={() => void exportRegistrations()}
                style={styles.actionButton}
              />
            ) : null}
          </View>
        </View>

        {invited.length > 0 ? (
          <View style={styles.volunteerSection}>
            <Text style={styles.sectionTitle}>
              Pozvaní dobrovolníci — čekají na odpověď ({invited.length})
            </Text>
            {invited.map((invitation) => (
              <View key={invitation.id} style={styles.volunteerRow}>
                <Ionicons name="hand-left-outline" size={18} color={colors.purpleDark} />
                <Text style={styles.volunteerName}>{invitation.full_name}</Text>
                {isCreator ? (
                  <Button
                    label="Stáhnout"
                    size="sm"
                    variant="ghost"
                    disabled={busyOfferId === invitation.id}
                    onPress={() => withdrawInvite(invitation)}
                  />
                ) : null}
              </View>
            ))}
          </View>
        ) : null}

        {offers.length > 0 ? (
          <View style={styles.volunteerSection}>
            <Text style={styles.sectionTitle}>
              Nabídky pomoci od dobrovolníků ({offers.length})
            </Text>
            {offers.map((offer) => (
              <View key={offer.id} style={styles.offerCard}>
                <View style={styles.personTop}>
                  {offer.avatar_url ? (
                    <Image source={{ uri: offer.avatar_url }} style={styles.avatar} />
                  ) : (
                    <View style={[styles.avatar, styles.avatarFallback]}>
                      <Text style={styles.avatarInitial}>
                        {offer.full_name.slice(0, 1).toUpperCase()}
                      </Text>
                    </View>
                  )}
                  <View style={styles.personText}>
                    <Text style={styles.personName}>{offer.full_name}</Text>
                    {offer.rating ? (
                      <View style={styles.ratingSummary}>
                        <Stars value={Math.round(offer.rating.average)} size={13} />
                        <Text style={styles.ratingSummaryText}>
                          {offer.rating.average.toLocaleString('cs-CZ', {
                            maximumFractionDigits: 1,
                          })}{' '}
                          ({offer.rating.count}× hodnocen/a)
                        </Text>
                      </View>
                    ) : (
                      <Text style={styles.personPhone}>Zatím bez hodnocení od pořadatelů</Text>
                    )}
                    {offer.volunteer_focus && offer.volunteer_focus.length > 0 ? (
                      <Text style={styles.personPhone}>
                        Pomáhá s: {offer.volunteer_focus.join(', ')}
                      </Text>
                    ) : null}
                  </View>
                </View>
                {offer.message ? (
                  <Text style={styles.offerMessage}>„{offer.message}“</Text>
                ) : null}
                {isCreator ? (
                  <View style={styles.buttonRow}>
                    <Button
                      label="Přijmout"
                      size="sm"
                      icon="checkmark"
                      loading={busyOfferId === offer.id}
                      disabled={Boolean(busyOfferId)}
                      onPress={() => decideOffer(offer, true)}
                      style={styles.flexButton}
                    />
                    <Button
                      label="Odmítnout"
                      size="sm"
                      variant="danger"
                      icon="close"
                      disabled={Boolean(busyOfferId)}
                      onPress={() => decideOffer(offer, false)}
                      style={styles.flexButton}
                    />
                  </View>
                ) : (
                  <Text style={styles.note}>
                    O nabídce rozhodne pořadatel, který akci založil.
                  </Text>
                )}
              </View>
            ))}
          </View>
        ) : null}

        {!isCreator ? (
          <Text style={styles.note}>
            O přihláškách, docházce a dobrovolnících rozhoduje jen pořadatel, který akci založil.
          </Text>
        ) : null}

        {registrations.length === 0 ? (
          <EmptyState
            title="Zatím nikdo není přihlášen"
            message="Až se někdo přihlásí, objeví se tady s kontaktem a stavem."
          />
        ) : (
          registrations.map((registration) => {
            const status = STATUS[registration.status]
            const picked = draft[registration.id]
            return (
              <View key={registration.id} style={styles.personCard}>
                <View style={styles.personTop}>
                  {registration.avatar_url ? (
                    <Image source={{ uri: registration.avatar_url }} style={styles.avatar} />
                  ) : (
                    <View style={[styles.avatar, styles.avatarFallback]}>
                      <Text style={styles.avatarInitial}>
                        {registration.full_name.slice(0, 1).toUpperCase()}
                      </Text>
                    </View>
                  )}
                  <View style={styles.personText}>
                    <Text style={styles.personName}>{registration.full_name}</Text>
                    {registration.phone ? (
                      <Text style={styles.personPhone}>{registration.phone}</Text>
                    ) : null}
                  </View>
                  <View style={styles.personChips}>
                    <Chip label={status.label} tone={status.tone} />
                    {registration.role === 'volunteer' ? (
                      <Chip label="Dobrovolník" tone="purple" />
                    ) : null}
                  </View>
                </View>

                {registration.excuse_message ? (
                  <Text style={styles.excuse}>
                    <Text style={styles.excuseLabel}>Omluvenka: </Text>„{registration.excuse_message}“
                  </Text>
                ) : null}

                {registration.status === 'pending' && isCreator && !ended ? (
                  <View style={styles.buttonRow}>
                    <Button
                      label="Schválit"
                      size="sm"
                      icon="checkmark"
                      loading={busyId === registration.id}
                      disabled={Boolean(busyId)}
                      onPress={() => changeStatus(registration, 'approved')}
                      style={styles.flexButton}
                    />
                    <Button
                      label="Zamítnout"
                      size="sm"
                      variant="danger"
                      icon="close"
                      disabled={Boolean(busyId)}
                      onPress={() => changeStatus(registration, 'rejected')}
                      style={styles.flexButton}
                    />
                  </View>
                ) : null}

                {registration.status === 'rejected' && isCreator && !started ? (
                  <Button
                    label={`Povolit znovu ${registration.role === 'volunteer' ? 'nabídnout pomoc' : 'přihlásit se'}`}
                    size="sm"
                    variant="ghost"
                    icon="arrow-undo-outline"
                    disabled={Boolean(busyId)}
                    onPress={() => changeStatus(registration, 'cancelled')}
                  />
                ) : null}

                {registration.status === 'approved' && isCreator && !started ? (
                  <Button
                    label="Odebrat z akce"
                    size="sm"
                    variant="danger"
                    icon="person-remove-outline"
                    disabled={Boolean(busyId)}
                    onPress={() => changeStatus(registration, 'rejected')}
                  />
                ) : null}

                {registration.status === 'approved' && started && !unlimited ? (
                  <View style={styles.attendanceBox}>
                    <Text style={styles.attendanceLabel}>Docházka</Text>
                    {registration.attendance_status !== 'not_marked' ? (
                      <Chip
                        label={
                          ATTENDANCE.find((option) => option.value === registration.attendance_status)
                            ?.label ?? 'Zapsáno'
                        }
                        tone={
                          registration.attendance_status === 'attended'
                            ? 'success'
                            : registration.attendance_status === 'no_show'
                              ? 'danger'
                              : 'neutral'
                        }
                      />
                    ) : isCreator ? (
                      <>
                        <View style={styles.buttonRow}>
                          {ATTENDANCE.map((option) => {
                            const active = picked === option.value
                            return (
                              <Pressable
                                key={option.value}
                                accessibilityRole="button"
                                accessibilityState={{ selected: active }}
                                onPress={() => pickAttendance(registration, option.value)}
                                style={[
                                  styles.attendanceButton,
                                  active && styles.attendanceButtonActive,
                                  active && option.value === 'no_show' && styles.attendanceNoShow,
                                ]}
                              >
                                <Ionicons
                                  name={option.icon}
                                  size={16}
                                  color={active ? '#FFFFFF' : colors.ink}
                                />
                                <Text
                                  style={[
                                    styles.attendanceText,
                                    active && styles.attendanceTextActive,
                                  ]}
                                >
                                  {option.label}
                                </Text>
                              </Pressable>
                            )
                          })}
                        </View>
                        {picked ? <Text style={styles.unsaved}>Neuloženo</Text> : null}
                      </>
                    ) : (
                      <Text style={styles.note}>Docházku zapíše pořadatel, který akci založil.</Text>
                    )}
                  </View>
                ) : null}

                {registration.role === 'volunteer' &&
                registration.status === 'approved' &&
                started &&
                (unlimited || registration.attendance_status === 'attended') ? (
                  <VolunteerRatingBox
                    name={registration.full_name}
                    registrationId={registration.id}
                    existing={volunteerRatings.get(registration.id) ?? null}
                    canRate={isCreator}
                    onSaved={() => void load()}
                  />
                ) : null}
              </View>
            )
          })
        )}

        {hasApproved && !unlimited && !started ? (
          <Text style={styles.note}>
            Docházku vyplníte, až akce začne. U akce s neomezenou kapacitou se docházka nevyplňuje.
          </Text>
        ) : null}

        {isCreator && started && !unlimited && counts.unmarked > 0 ? (
          <View style={styles.confirmBox}>
            <Button
              label={changeCount > 0 ? `Potvrdit docházku (${changeCount})` : 'Potvrdit docházku'}
              icon="checkmark-done-outline"
              disabled={changeCount === 0}
              loading={savingAttendance}
              onPress={confirmAttendance}
            />
            <Text style={styles.hintCenter}>
              Kdo je označený jako Přišel/a, dostane žádost o ohodnocení akce. Potvrzenou
              docházku už nejde změnit.
            </Text>
          </View>
        ) : null}

        <View style={styles.dangerBox}>
          <Text style={styles.dangerTitle}>Zrušení akce</Text>
          {event.deletion_needs_consent ? (
            <Text style={styles.note}>
              Akci pořádáte s dalšími organizacemi — zrušit ji jde jen s jejich souhlasem. Ten
              zatím vyřídíte na webu.
            </Text>
          ) : canCancel ? (
            <>
              <Button
                label="Zrušit akci"
                variant="danger"
                icon="ban-outline"
                loading={cancelling}
                onPress={cancelEvent}
              />
              <Text style={styles.hintCenter}>
                Zrušit lze nejpozději {EVENT_CANCELLATION_CUTOFF_HOURS} hodiny před začátkem.
              </Text>
            </>
          ) : (
            <Text style={styles.note}>
              Akci už nelze zrušit — zrušení jde nejpozději {EVENT_CANCELLATION_CUTOFF_HOURS}{' '}
              hodiny před začátkem.
            </Text>
          )}
        </View>

        {error ? <Text style={styles.error}>{error}</Text> : null}
      </ScrollView>

      <Modal
        visible={messageOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!sendingMessage) setMessageOpen(false)
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Zpráva přihlášeným</Text>
            <Text style={styles.modalHint}>
              Dostanou ji všichni, kdo mají potvrzenou nebo čekající přihlášku.
            </Text>
            <TextInput
              value={message}
              onChangeText={setMessage}
              placeholder="Např. Prosím přijďte o deset minut dřív, budeme chystat sál."
              placeholderTextColor={colors.inkFaint}
              multiline
              numberOfLines={5}
              maxLength={1000}
              style={styles.messageInput}
            />
            <View style={styles.buttonRow}>
              <Button
                label="Zrušit"
                variant="ghost"
                disabled={sendingMessage}
                onPress={() => setMessageOpen(false)}
                style={styles.flexButton}
              />
              <Button
                label="Odeslat"
                loading={sendingMessage}
                onPress={() => void sendMessage()}
                style={styles.flexButton}
              />
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  )
}

function Stars({ value, size = 22 }: { value: number; size?: number }) {
  return (
    <View style={styles.stars}>
      {[1, 2, 3, 4, 5].map((star) => (
        <Ionicons
          key={star}
          name={star <= value ? 'star' : 'star-outline'}
          size={size}
          color={colors.warning}
        />
      ))}
    </View>
  )
}

function VolunteerRatingBox({
  name,
  registrationId,
  existing,
  canRate,
  onSaved,
}: {
  name: string
  registrationId: string
  existing: VolunteerRating | null
  canRate: boolean
  onSaved: () => void
}) {
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const [saving, setSaving] = useState(false)

  if (existing) {
    return (
      <View style={styles.ratingBox}>
        <Text style={styles.attendanceLabel}>Hodnocení dobrovolníka</Text>
        <Stars value={existing.rating} size={16} />
        {existing.comment ? <Text style={styles.ratingComment}>„{existing.comment}“</Text> : null}
      </View>
    )
  }

  if (!canRate) {
    return (
      <Text style={styles.note}>Dobrovolníka ohodnotí pořadatel, který akci založil.</Text>
    )
  }

  const save = () => {
    if (rating === 0) {
      Alert.alert('Chybí hodnocení', 'Vyberte počet hvězdiček.')
      return
    }
    Alert.alert(
      'Uložit hodnocení dobrovolníka?',
      `${name} dostane od vás ${rating} z 5 hvězdiček. Hodnocení se ukáže na kartě dobrovolníka a pak už ho nepůjde změnit.`,
      [
        { text: 'Zpět', style: 'cancel' },
        {
          text: 'Uložit natrvalo',
          onPress: () => {
            void (async () => {
              setSaving(true)
              try {
                await rateVolunteer(registrationId, rating, comment)
                Alert.alert(
                  'Hodnocení uloženo',
                  'Ostatní pořadatelé ho uvidí na kartě dobrovolníka.',
                )
                onSaved()
              } catch (cause) {
                Alert.alert(
                  'Hodnocení se nepodařilo uložit',
                  cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
                )
              } finally {
                setSaving(false)
              }
            })()
          },
        },
      ],
    )
  }

  return (
    <View style={styles.ratingBox}>
      <Text style={styles.attendanceLabel}>Jak vám {name} pomohl/a?</Text>
      <View style={styles.starPicker}>
        {[1, 2, 3, 4, 5].map((star) => (
          <Pressable
            key={star}
            accessibilityRole="button"
            accessibilityLabel={`${star} z 5 hvězdiček`}
            accessibilityState={{ selected: star <= rating }}
            hitSlop={6}
            onPress={() => setRating(star)}
          >
            <Ionicons
              name={star <= rating ? 'star' : 'star-outline'}
              size={30}
              color={colors.warning}
            />
          </Pressable>
        ))}
      </View>
      <TextInput
        value={comment}
        onChangeText={setComment}
        placeholder="Krátká poznámka pro ostatní pořadatele (nepovinné)"
        placeholderTextColor={colors.inkFaint}
        multiline
        maxLength={500}
        style={styles.ratingInput}
      />
      <Button
        label="Uložit hodnocení"
        size="sm"
        loading={saving}
        disabled={saving}
        onPress={save}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, paddingBottom: spacing.xxxl, gap: spacing.md },
  eventCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  eventTitle: { fontSize: fontSize.xl, fontWeight: '800', color: colors.ink, letterSpacing: -0.5 },
  eventMeta: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  rowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
  actionButton: { flexGrow: 1 },
  note: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  volunteerSection: { gap: spacing.sm },
  sectionTitle: {
    fontSize: fontSize.md,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: -0.2,
  },
  volunteerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  volunteerName: { flex: 1, fontSize: fontSize.sm, fontWeight: '700', color: colors.ink },
  offerCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.purplePale,
    padding: spacing.lg,
    gap: spacing.md,
  },
  offerMessage: {
    fontSize: fontSize.sm,
    color: colors.ink,
    lineHeight: 20,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  ratingSummary: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  ratingSummaryText: { fontSize: fontSize.xs, color: colors.inkMuted },
  stars: { flexDirection: 'row', gap: 1 },
  ratingBox: {
    gap: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
    padding: spacing.md,
  },
  ratingComment: { fontSize: fontSize.sm, color: colors.ink, lineHeight: 20 },
  starPicker: { flexDirection: 'row', gap: spacing.xs },
  ratingInput: {
    minHeight: 72,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: spacing.sm,
    fontSize: fontSize.sm,
    color: colors.ink,
    textAlignVertical: 'top',
  },
  personCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  personTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.purplePale },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  avatarInitial: { fontSize: fontSize.md, fontWeight: '800', color: colors.purpleDark },
  personText: { flex: 1, gap: 2 },
  personName: { fontSize: fontSize.md, fontWeight: '700', color: colors.ink },
  personPhone: { fontSize: fontSize.sm, color: colors.inkMuted },
  personChips: { gap: spacing.xs, alignItems: 'flex-end' },
  excuse: { fontSize: fontSize.sm, color: colors.ink, lineHeight: 20 },
  excuseLabel: { fontWeight: '700' },
  buttonRow: { flexDirection: 'row', gap: spacing.sm },
  flexButton: { flex: 1 },
  attendanceBox: { gap: spacing.sm },
  attendanceLabel: { fontSize: fontSize.xs, fontWeight: '700', color: colors.inkMuted },
  attendanceButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: spacing.xs,
  },
  attendanceButtonActive: { backgroundColor: colors.purple, borderColor: colors.purple },
  attendanceNoShow: { backgroundColor: colors.danger, borderColor: colors.danger },
  attendanceText: { fontSize: fontSize.xs, fontWeight: '600', color: colors.ink, textAlign: 'center' },
  attendanceTextActive: { color: '#FFFFFF' },
  unsaved: { fontSize: fontSize.xs, color: colors.warning, fontWeight: '700' },
  confirmBox: { gap: spacing.sm },
  hintCenter: {
    fontSize: fontSize.xs,
    color: colors.inkFaint,
    textAlign: 'center',
    lineHeight: 18,
  },
  dangerBox: {
    borderWidth: 1,
    borderColor: colors.dangerPale,
    backgroundColor: colors.dangerPale,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  dangerTitle: { fontSize: fontSize.md, fontWeight: '800', color: colors.danger },
  error: { fontSize: fontSize.sm, color: colors.danger, textAlign: 'center' },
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
  modalHint: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  messageInput: {
    minHeight: 120,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    fontSize: fontSize.md,
    color: colors.ink,
    textAlignVertical: 'top',
  },
})
