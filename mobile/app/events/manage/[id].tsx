import { Ionicons } from '@expo/vector-icons'
import { Image } from 'expo-image'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { useCallback, useMemo, useState } from 'react'
import {
  Alert,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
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
  loadManageableEvent,
  loadManageRegistrations,
  sendEventMessage,
  type ManageRegistration,
} from '@/lib/events'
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
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Record<string, AttendanceStatus>>({})
  const [savingAttendance, setSavingAttendance] = useState(false)
  const [messageOpen, setMessageOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [sendingMessage, setSendingMessage] = useState(false)
  const [cancelling, setCancelling] = useState(false)

  const load = useCallback(
    async (mode: 'initial' | 'refresh' = 'initial') => {
      if (!id || !user) return
      if (mode === 'refresh') setRefreshing(true)
      setError(null)
      try {
        const [loadedEvent, rows] = await Promise.all([
          loadManageableEvent(id),
          loadManageRegistrations(id),
        ])
        setEvent(loadedEvent)
        setRegistrations(rows)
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

  const cancelEvent = () => {
    if (!event) return
    Alert.alert(
      `Zrušit akci „${event.title}“?`,
      'Všichni přihlášení dostanou upozornění a akce zmizí z přehledu. Zrušení nejde vrátit zpět.',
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
          </View>
        </View>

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
