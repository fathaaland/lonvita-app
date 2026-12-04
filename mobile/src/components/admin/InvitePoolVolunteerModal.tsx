import { Ionicons } from '@expo/vector-icons'
import { useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'

import { Button } from '@/components/Button'
import {
  inviteVolunteerToEvent,
  loadEventIdsUserIsOn,
  loadInvitableEvents,
  loadPendingInvitationEventIds,
  type InvitableEvent,
} from '@/lib/admin'
import { formatLongDate, formatTime } from '@/lib/format'
import { useAuth } from '@/providers/auth'
import { colors, fontSize, radius, spacing } from '@/theme'

const MESSAGE_MAX_LENGTH = 500

/** Asks one volunteer from the pool to help on one of the viewer's upcoming events — the ones they
 * founded themselves. The volunteer accepts or declines in their profile. */
export function InvitePoolVolunteerModal({
  volunteer,
  onClose,
}: {
  /** Who's being invited; null keeps the modal closed. */
  volunteer: { user_id: string; full_name: string } | null
  onClose: () => void
}) {
  const {
    user,
    administeredMunicipalityIds,
    volunteerPoolMunicipalityIds,
    isSuperAdmin,
  } = useAuth()

  const [events, setEvents] = useState<InvitableEvent[] | null>(null)
  const [eventId, setEventId] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!volunteer || !user) return
    let active = true
    setEvents(null)
    setEventId(null)
    setMessage('')
    setError(null)
    void (async () => {
      try {
        const all = await loadInvitableEvents(user.id, administeredMunicipalityIds)
        const upcoming = all
          .filter(
            (event) =>
              event.creator_for_viewer &&
              event.status !== 'cancelled' &&
              (event.end_date_time
                ? new Date(event.end_date_time).getTime() > Date.now()
                : new Date(event.date_time).getTime() > Date.now()) &&
              // Only from the pool of an obec that let them in (lib/volunteers/pool).
              (isSuperAdmin ||
                (Boolean(event.municipality_id) &&
                  volunteerPoolMunicipalityIds.includes(event.municipality_id as string))),
          )
          .sort((a, b) => a.date_time.localeCompare(b.date_time))
        const ids = upcoming.map((event) => event.id)
        const [invited, onEvent] = await Promise.all([
          loadPendingInvitationEventIds(volunteer.user_id, ids).catch(() => new Set<string>()),
          loadEventIdsUserIsOn(volunteer.user_id, ids).catch(() => new Set<string>()),
        ])
        if (!active) return
        setEvents(upcoming.filter((event) => !invited.has(event.id) && !onEvent.has(event.id)))
      } catch (cause) {
        if (!active) return
        setEvents([])
        setError(cause instanceof Error ? cause.message : 'Akce se nepodařilo načíst.')
      }
    })()
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [volunteer?.user_id, user?.id])

  const send = async () => {
    if (!volunteer || !eventId) return
    setSending(true)
    try {
      await inviteVolunteerToEvent(eventId, volunteer.user_id, message)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Pozvánku se nepodařilo odeslat.')
    } finally {
      setSending(false)
    }
  }

  const close = () => {
    if (sending) return
    onClose()
  }

  return (
    <Modal visible={volunteer !== null} transparent animationType="fade" onRequestClose={close}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>Pozvat na akci</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Zavřít" onPress={close} hitSlop={8}>
              <Ionicons name="close" size={22} color={colors.ink} />
            </Pressable>
          </View>
          <Text style={styles.description}>
            {volunteer?.full_name} dostane pozvánku a rozhodne se sám. Když ji přijme, bude na akci
            zapsaný jako dobrovolník a nezabere místo účastníkům.
          </Text>

          {events === null ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator color={colors.purple} />
              <Text style={styles.muted}>Načítám vaše akce…</Text>
            </View>
          ) : events.length === 0 ? (
            <Text style={styles.muted}>
              {error ??
                `Nemáte žádnou nadcházející akci, kterou jste sami založili a kde ještě ${
                  volunteer?.full_name ?? 'dobrovolník'
                } nepomáhá.`}
            </Text>
          ) : (
            <>
              <Text style={styles.label}>Akce</Text>
              <ScrollView style={styles.eventList} contentContainerStyle={styles.eventListContent}>
                {events.map((event) => {
                  const active = event.id === eventId
                  return (
                    <Pressable
                      key={event.id}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                      onPress={() => setEventId(event.id)}
                      style={[styles.eventRow, active && styles.eventRowActive]}
                    >
                      <Ionicons
                        name={active ? 'radio-button-on' : 'radio-button-off'}
                        size={19}
                        color={active ? colors.purple : colors.inkFaint}
                      />
                      <View style={styles.eventText}>
                        <Text style={styles.eventTitle} numberOfLines={2}>
                          {event.title}
                        </Text>
                        <Text style={styles.eventMeta}>
                          {formatLongDate(event.date_time)} · {formatTime(event.date_time)}
                        </Text>
                      </View>
                    </Pressable>
                  )
                })}
              </ScrollView>

              <Text style={styles.label}>S čím potřebujete pomoct (nepovinné)</Text>
              <TextInput
                value={message}
                onChangeText={setMessage}
                placeholder="Např. potřebujeme odvézt dva seniory z Lhoty a zpět."
                placeholderTextColor={colors.inkFaint}
                multiline
                maxLength={MESSAGE_MAX_LENGTH}
                style={styles.messageInput}
              />
            </>
          )}

          {error && events !== null && events.length > 0 ? (
            <Text style={styles.error}>{error}</Text>
          ) : null}

          <View style={styles.actions}>
            <Button
              label="Zrušit"
              variant="ghost"
              size="sm"
              disabled={sending}
              onPress={close}
              style={styles.flexButton}
            />
            <Button
              label="Poslat pozvánku"
              size="sm"
              loading={sending}
              disabled={!eventId || events === null || events.length === 0}
              onPress={() => void send()}
              style={styles.flexButton}
            />
          </View>
        </View>
      </View>
    </Modal>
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
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
    maxHeight: '85%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  title: { flex: 1, fontSize: fontSize.lg, fontWeight: '800', color: colors.ink },
  description: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  muted: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  label: { fontSize: fontSize.xs, fontWeight: '700', color: colors.inkMuted, marginBottom: -spacing.sm },
  eventList: { maxHeight: 220 },
  eventListContent: { gap: spacing.xs },
  eventRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    padding: spacing.md,
  },
  eventRowActive: { borderColor: colors.purpleLight, backgroundColor: colors.purplePale },
  eventText: { flex: 1, gap: 2 },
  eventTitle: { fontSize: fontSize.sm, fontWeight: '700', color: colors.ink },
  eventMeta: { fontSize: fontSize.xs, color: colors.inkMuted },
  messageInput: {
    minHeight: 80,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    fontSize: fontSize.sm,
    color: colors.ink,
    textAlignVertical: 'top',
  },
  error: { fontSize: fontSize.xs, color: colors.danger },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  flexButton: { flex: 1 },
})
