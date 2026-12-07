import { Ionicons } from '@expo/vector-icons'
import { useEffect, useState } from 'react'
import {
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'

import { Button } from '@/components/Button'
import { Chip } from '@/components/Chip'
import { EmptyState } from '@/components/EmptyState'
import {
  decideCoOrganizingRequest,
  decideEscalatedDeletionRequest,
  decideOrganizerRequest,
  decideReviewComplaint,
  loadCoOrganizingRequests,
  loadEscalatedDeletionRequests,
  loadOrganizerRequests,
  loadReviewComplaints,
  VOLUNTEER_ACCESS_KIND,
  type CoOrganizingRequestRow,
  type EscalatedDeletionRow,
  type OrganizerRequestRow,
  type ReviewComplaintRow,
} from '@/lib/admin'
import { formatLongDate } from '@/lib/format'
import { colors, fontSize, radius, spacing } from '@/theme'

const ORGANIZATION_TYPE_LABELS: Record<string, string> = {
  business: 'Podnik',
  association: 'Spolek',
  individual: 'Jednotlivec',
  municipality: 'Obec',
}

const typeLabel = (type: string | null) =>
  type ? (ORGANIZATION_TYPE_LABELS[type] ?? 'Jednotlivec') : null

/** Everything waiting on the obec's decision: role requests, co-organizing invitations, requests
 * to leave a co-organized event and complaints about reviews. */
export function AdminRequests({
  municipalityId,
  onPendingCountChange,
}: {
  municipalityId: string
  onPendingCountChange?: (count: number) => void
}) {
  const [organizerRequests, setOrganizerRequests] = useState<OrganizerRequestRow[]>([])
  const [coOrganizing, setCoOrganizing] = useState<CoOrganizingRequestRow[]>([])
  const [escalated, setEscalated] = useState<EscalatedDeletionRow[]>([])
  const [complaints, setComplaints] = useState<ReviewComplaintRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    try {
      const [roles, coOrg, leaving, reviews] = await Promise.all([
        loadOrganizerRequests(municipalityId),
        loadCoOrganizingRequests(municipalityId),
        loadEscalatedDeletionRequests(municipalityId).catch(() => [] as EscalatedDeletionRow[]),
        loadReviewComplaints(municipalityId).catch(() => [] as ReviewComplaintRow[]),
      ])
      setOrganizerRequests(roles)
      setCoOrganizing(coOrg)
      setEscalated(leaving)
      setComplaints(reviews)
      onPendingCountChange?.(roles.length + coOrg.length + leaving.length + reviews.length)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [municipalityId])

  const total =
    organizerRequests.length + coOrganizing.length + escalated.length + complaints.length

  const decideRole = (
    request: OrganizerRequestRow,
    decision: 'approve-all' | 'approve-role' | 'reject',
  ) => {
    const accessOnly = request.kind === VOLUNTEER_ACCESS_KIND
    const title =
      decision === 'reject'
        ? `Zamítnout žádost – ${request.full_name}?`
        : accessOnly
          ? `Povolit přístup k dobrovolníkům – ${request.full_name}?`
          : decision === 'approve-all'
            ? `Schválit vše – ${request.full_name}?`
            : `Schválit roli organizátora – ${request.full_name}?`
    const message =
      decision === 'reject'
        ? accessOnly
          ? 'Organizátor se dozví, že přístup k dobrovolníkům nedostane. Roli organizátora si ponechá.'
          : 'Žadatel se dozví, že jeho žádost byla zamítnuta. Rozhodnutí nejde vrátit.'
        : accessOnly || decision === 'approve-all'
          ? `${request.full_name} získá přístup k poolu dobrovolníků obce a jejího mikroregionu.`
          : `${request.full_name} získá roli organizátora a bude moct zakládat akce.`
    Alert.alert(title, message, [
      { text: 'Zpět', style: 'cancel' },
      {
        text: decision === 'reject' ? 'Zamítnout' : 'Schválit',
        style: decision === 'reject' ? 'destructive' : 'default',
        onPress: () => {
          void (async () => {
            setBusyId(request.id)
            try {
              await decideOrganizerRequest(request.id, decision !== 'reject', decision === 'approve-all')
              await load()
            } catch (cause) {
              Alert.alert(
                'Žádost se nepodařilo vyřídit',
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

  const decideCoOrganizing = (request: CoOrganizingRequestRow, approve: boolean) => {
    Alert.alert(
      approve
        ? `Přijmout spolupořádání akce „${request.event_title}“?`
        : `Odmítnout pozvánku na akci „${request.event_title}“?`,
      approve
        ? 'Obec se stane spolupořadatelem a bude moct akci upravovat. Rozhodnutí nejde vrátit.'
        : `${request.requested_by_name} se dozví, že pozvánku odmítáte. Rozhodnutí nejde vrátit.`,
      [
        { text: 'Zpět', style: 'cancel' },
        {
          text: approve ? 'Přijmout' : 'Odmítnout',
          style: approve ? 'default' : 'destructive',
          onPress: () => {
            void (async () => {
              setBusyId(request.id)
              try {
                await decideCoOrganizingRequest(request.id, approve)
                await load()
              } catch (cause) {
                Alert.alert(
                  'Žádost se nepodařilo vyřídit',
                  cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
                )
              } finally {
                setBusyId(null)
              }
            })()
          },
        },
      ],
    )
  }

  const decideEscalated = (request: EscalatedDeletionRow, remove: boolean) => {
    Alert.alert(
      remove
        ? `Odebrat ${request.requested_by_name} z akce?`
        : `Zamítnout žádost o odchod z akce „${request.event_title}“?`,
      remove
        ? `Akci přestane pořádat i bez souhlasu spolupořadatele${request.requester_is_organizer ? ' a akce přejde na spolupořadatele' : ''}. Akce sama zůstane, jak je.`
        : `${request.requested_by_name} zůstane pořadatelem akce. Rozhodnutí nejde vrátit.`,
      [
        { text: 'Zpět', style: 'cancel' },
        {
          text: remove ? 'Odebrat' : 'Zamítnout',
          style: remove ? 'destructive' : 'default',
          onPress: () => {
            void (async () => {
              setBusyId(request.id)
              try {
                await decideEscalatedDeletionRequest(request.id, remove)
                await load()
              } catch (cause) {
                Alert.alert(
                  'Žádost se nepodařilo vyřídit',
                  cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
                )
              } finally {
                setBusyId(null)
              }
            })()
          },
        },
      ],
    )
  }

  if (loading) {
    return <EmptyState title="Načítám žádosti…" message="Chvíli prosím." />
  }

  if (total === 0) {
    return <EmptyState title="Žádné čekající žádosti" message="Obec má všechno vyřízené." />
  }

  return (
    <View style={styles.wrap}>
      {organizerRequests.length > 0 ? (
        <Section icon="person-add-outline" title="Žádosti organizátorů">
          {organizerRequests.map((request) => {
            const accessOnly = request.kind === VOLUNTEER_ACCESS_KIND
            return (
              <View key={request.id} style={styles.card}>
                <Text style={styles.name}>{request.full_name}</Text>
                <Text style={styles.meta}>{formatLongDate(request.created_at)}</Text>
                {accessOnly ? (
                  <Text style={styles.body}>
                    Organizátor žádá o přístup k poolu dobrovolníků.
                  </Text>
                ) : request.volunteer_access_requested ? (
                  <Text style={styles.body}>Žádá i o přístup k poolu dobrovolníků.</Text>
                ) : null}
                {request.organization_name ? (
                  <Text style={styles.body}>
                    Za <Text style={styles.strong}>{request.organization_name}</Text>
                    {typeLabel(request.organization_type) ? ` · ${typeLabel(request.organization_type)}` : ''}
                  </Text>
                ) : null}
                {request.reason ? <Text style={styles.reason}>„{request.reason}“</Text> : null}

                <View style={styles.buttonRow}>
                  {accessOnly ? null : request.volunteer_access_requested ? (
                    <Button
                      label="Schválit vše"
                      size="sm"
                      disabled={Boolean(busyId)}
                      onPress={() => decideRole(request, 'approve-all')}
                      style={styles.flexButton}
                    />
                  ) : null}
                  <Button
                    label={accessOnly ? 'Povolit přístup' : request.volunteer_access_requested ? 'Jen pořádání' : 'Schválit'}
                    size="sm"
                    variant={request.volunteer_access_requested && !accessOnly ? 'secondary' : 'primary'}
                    disabled={Boolean(busyId)}
                    onPress={() => decideRole(request, accessOnly ? 'approve-all' : 'approve-role')}
                    style={styles.flexButton}
                  />
                  <Button
                    label="Zamítnout"
                    size="sm"
                    variant="danger"
                    disabled={Boolean(busyId)}
                    onPress={() => decideRole(request, 'reject')}
                    style={styles.flexButton}
                  />
                </View>
              </View>
            )
          })}
        </Section>
      ) : null}

      {coOrganizing.length > 0 ? (
        <Section icon="people-circle-outline" title="Pozvánky obci ke spolupořádání">
          {coOrganizing.map((request) => (
            <View key={request.id} style={styles.card}>
              <Text style={styles.name}>{request.event_title}</Text>
              <Text style={styles.meta}>
                zve {request.requested_by_name} · platí do {formatLongDate(request.expires_at)}
              </Text>
              <Text style={styles.body}>
                {request.organization_name} se stane spolupořadatelem a bude moct akci upravovat.
              </Text>
              <View style={styles.buttonRow}>
                <Button
                  label="Přijmout"
                  size="sm"
                  disabled={Boolean(busyId)}
                  onPress={() => decideCoOrganizing(request, true)}
                  style={styles.flexButton}
                />
                <Button
                  label="Odmítnout"
                  size="sm"
                  variant="danger"
                  disabled={Boolean(busyId)}
                  onPress={() => decideCoOrganizing(request, false)}
                  style={styles.flexButton}
                />
              </View>
            </View>
          ))}
        </Section>
      ) : null}

      {escalated.length > 0 ? (
        <Section icon="person-remove-outline" title="Žádosti o zrušení spolupořadatelství">
          {escalated.map((request) => (
            <View key={request.id} style={styles.card}>
              <Text style={styles.name}>{request.event_title}</Text>
              <Text style={styles.meta}>rozhodněte do {formatLongDate(request.expires_at)}</Text>
              <Text style={styles.body}>
                <Text style={styles.strong}>{request.requested_by_name}</Text> chce přestat akci
                pořádat, <Text style={styles.strong}>{request.rejected_by_name}</Text> nesouhlasí.
                {request.requester_is_organizer
                  ? ' Je hlavním pořadatelem — když ho odeberete, akce přejde na spolupořadatele.'
                  : ''}
              </Text>
              <View style={styles.buttonRow}>
                <Button
                  label="Odebrat žadatele"
                  size="sm"
                  variant="danger"
                  disabled={Boolean(busyId)}
                  onPress={() => decideEscalated(request, true)}
                  style={styles.flexButton}
                />
                <Button
                  label="Zamítnout"
                  size="sm"
                  variant="secondary"
                  disabled={Boolean(busyId)}
                  onPress={() => decideEscalated(request, false)}
                  style={styles.flexButton}
                />
              </View>
            </View>
          ))}
        </Section>
      ) : null}

      {complaints.length > 0 ? (
        <Section icon="flag-outline" title="Stížnosti na recenze">
          {complaints.map((complaint) => (
            <ComplaintCard
              key={complaint.id}
              complaint={complaint}
              busy={busyId === complaint.id}
              onDecided={load}
              onBusy={(busy) => setBusyId(busy ? complaint.id : null)}
            />
          ))}
        </Section>
      ) : null}
    </View>
  )
}

function Section({
  icon,
  title,
  children,
}: {
  icon: keyof typeof Ionicons.glyphMap
  title: string
  children: React.ReactNode
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Ionicons name={icon} size={17} color={colors.purpleDark} />
        <Text style={styles.sectionTitle}>{title}</Text>
      </View>
      {children}
    </View>
  )
}

export function ComplaintCard({
  complaint,
  busy,
  onDecided,
  onBusy,
}: {
  complaint: ReviewComplaintRow
  busy: boolean
  onDecided: () => Promise<void> | void
  onBusy: (busy: boolean) => void
}) {
  const [decision, setDecision] = useState<'uphold' | 'reject' | null>(null)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const { review } = complaint
  const isRating = complaint.review_type === 'volunteer-rating'

  const close = () => {
    if (saving) return
    setDecision(null)
    setNote('')
  }

  const submit = async () => {
    if (!decision) return
    setSaving(true)
    onBusy(true)
    try {
      await decideReviewComplaint(complaint.id, decision === 'uphold', note)
      setDecision(null)
      setNote('')
      await onDecided()
    } catch (cause) {
      Alert.alert(
        'Stížnost se nepodařilo vyřídit',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setSaving(false)
      onBusy(false)
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.name}>
        {isRating
          ? `Hodnocení dobrovolníka ${review?.subject_name ?? ''}`.trim()
          : `Recenze pro ${review?.subject_name ?? 'pořadatele'}`}
      </Text>
      <Text style={styles.meta}>{complaint.event_title}</Text>

      {review ? (
        <View style={styles.quote}>
          <View style={styles.stars}>
            {[1, 2, 3, 4, 5].map((star) => (
              <Ionicons
                key={star}
                name={star <= review.rating ? 'star' : 'star-outline'}
                size={15}
                color={colors.warning}
              />
            ))}
          </View>
          {review.comment ? (
            <Text style={styles.body}>„{review.comment}“</Text>
          ) : (
            <Text style={styles.muted}>Bez komentáře.</Text>
          )}
          <Text style={styles.meta}>
            Napsal(a) {review.author_name}, {formatLongDate(review.created_at)}
          </Text>
        </View>
      ) : (
        <Text style={styles.muted}>Recenze už neexistuje — stížnost stačí uzavřít.</Text>
      )}

      <Text style={styles.meta}>
        Nahlásil(a) {complaint.complainant_name}, {formatLongDate(complaint.created_at)}
      </Text>
      <Text style={styles.body}>{complaint.reason}</Text>

      <View style={styles.buttonRow}>
        <Button
          label="Odstranit recenzi"
          size="sm"
          variant="danger"
          disabled={busy}
          onPress={() => setDecision('uphold')}
          style={styles.flexButton}
        />
        <Button
          label="Ponechat"
          size="sm"
          variant="secondary"
          disabled={busy}
          onPress={() => setDecision('reject')}
          style={styles.flexButton}
        />
      </View>

      <Modal
        visible={decision !== null}
        transparent
        animationType="fade"
        onRequestClose={close}
      >
        <View style={styles.overlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {decision === 'uphold' ? 'Odstranit recenzi?' : 'Ponechat recenzi?'}
            </Text>
            <Text style={styles.body}>
              {decision === 'uphold'
                ? `Recenze zmizí a přestane se počítat do hodnocení ${isRating ? 'dobrovolníka' : 'pořadatele'}. Vrátit to nejde.`
                : 'Recenze zůstane a stížnost na ni už nepůjde podat znovu.'}{' '}
              {complaint.complainant_name} dostane oznámení.
            </Text>
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder="Zdůvodnění (nepovinné)"
              placeholderTextColor={colors.inkFaint}
              multiline
              maxLength={500}
              style={styles.noteInput}
            />
            <View style={styles.buttonRow}>
              <Button
                label="Zpět"
                variant="ghost"
                size="sm"
                disabled={saving}
                onPress={close}
                style={styles.flexButton}
              />
              <Button
                label={decision === 'uphold' ? 'Odstranit' : 'Ponechat'}
                size="sm"
                variant={decision === 'uphold' ? 'danger' : 'primary'}
                loading={saving}
                onPress={() => void submit()}
                style={styles.flexButton}
              />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.xl },
  section: { gap: spacing.sm },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  sectionTitle: { fontSize: fontSize.sm, fontWeight: '800', color: colors.ink },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 5,
  },
  name: { fontSize: fontSize.sm, fontWeight: '800', color: colors.ink },
  meta: { fontSize: fontSize.xs, color: colors.inkMuted },
  body: { fontSize: fontSize.sm, color: colors.ink, lineHeight: 20 },
  strong: { fontWeight: '700' },
  muted: { fontSize: fontSize.xs, color: colors.inkMuted, fontStyle: 'italic' },
  reason: {
    fontSize: fontSize.sm,
    color: colors.ink,
    lineHeight: 20,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  quote: {
    gap: 3,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  stars: { flexDirection: 'row', gap: 1 },
  buttonRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  flexButton: { flex: 1 },
  overlay: {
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
  noteInput: {
    minHeight: 88,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    fontSize: fontSize.sm,
    color: colors.ink,
    textAlignVertical: 'top',
  },
})
