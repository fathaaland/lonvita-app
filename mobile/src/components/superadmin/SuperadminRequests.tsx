import { Ionicons } from '@expo/vector-icons'
import { useEffect, useState } from 'react'
import { Alert, StyleSheet, Text, View } from 'react-native'

import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { ComplaintCard } from '@/components/admin/AdminRequests'
import {
  VOLUNTEER_ACCESS_KIND,
  decideCoOrganizingRequest,
  decideEscalatedDeletionRequest,
  decideOrganizerRequest,
  loadEscalatedDeletionRequests,
  loadReviewComplaints,
  type EscalatedDeletionRow,
  type ReviewComplaintRow,
} from '@/lib/admin'
import { formatLongDate } from '@/lib/format'
import {
  loadPlatformCoOrganizingRequests,
  loadPlatformOrganizerRequests,
  loadPlatformReviewComplaints,
  type PlatformCoOrganizingRequest,
  type PlatformOrganizerRequest,
  type SuperAdminMunicipality,
} from '@/lib/superadmin'
import { colors, fontSize, radius, spacing } from '@/theme'

const ORGANIZATION_TYPE_LABELS: Record<string, string> = {
  business: 'Podnik',
  association: 'Spolek',
  individual: 'Jednotlivec',
  municipality: 'Obec',
}

const typeLabel = (type: string | null) =>
  type ? (ORGANIZATION_TYPE_LABELS[type] ?? 'Jednotlivec') : null

type PlatformEscalatedRow = EscalatedDeletionRow & { municipality_name: string }

/** Everything waiting on a platform decision across every obec: role requests, co-organizing
 * invitations, complaints the obec is a party to, and — for obce without an admin — the escalated
 * requests their own admin would otherwise decide. */
export function SuperadminRequests({
  municipalities,
  onPendingCountChange,
}: {
  municipalities: SuperAdminMunicipality[]
  onPendingCountChange?: (count: number) => void
}) {
  const [organizerRequests, setOrganizerRequests] = useState<PlatformOrganizerRequest[]>([])
  const [coOrganizing, setCoOrganizing] = useState<PlatformCoOrganizingRequest[]>([])
  const [complaints, setComplaints] = useState<ReviewComplaintRow[]>([])
  const [escalated, setEscalated] = useState<PlatformEscalatedRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)

  const withoutAdmin = municipalities.filter((municipality) => !municipality.has_admin)

  const load = async () => {
    setLoading(true)
    try {
      const perMunicipality = await Promise.all(
        withoutAdmin.map(async (municipality) => {
          const [leaving, reviews] = await Promise.all([
            loadEscalatedDeletionRequests(municipality.id).catch(
              () => [] as EscalatedDeletionRow[],
            ),
            loadReviewComplaints(municipality.id).catch(
              () => [] as ReviewComplaintRow[],
            ),
          ])
          return { municipality, leaving, reviews }
        }),
      )
      const [roles, coOrg, platformReviews] = await Promise.all([
        loadPlatformOrganizerRequests(),
        loadPlatformCoOrganizingRequests(),
        loadPlatformReviewComplaints(),
      ])

      const platformIds = new Set(platformReviews.map((complaint) => complaint.id))
      const extraReviews = perMunicipality.flatMap(({ municipality, reviews }) =>
        reviews
          .filter((complaint) => !platformIds.has(complaint.id))
          .map((complaint) => ({
            ...complaint,
            municipality_id: complaint.municipality_id ?? municipality.id,
          })),
      )

      setOrganizerRequests(roles)
      setCoOrganizing(coOrg)
      setComplaints([...platformReviews, ...extraReviews])
      setEscalated(
        perMunicipality.flatMap(({ municipality, leaving }) =>
          leaving.map((request) => ({
            ...request,
            municipality_name: municipality.name,
          })),
        ),
      )
      onPendingCountChange?.(roles.length + coOrg.length + platformReviews.length)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [municipalities])

  const total =
    organizerRequests.length + coOrganizing.length + complaints.length + escalated.length

  const decideRole = (
    request: PlatformOrganizerRequest,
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
          ? `${request.full_name} získá přístup k poolu dobrovolníků obce ${request.municipality_name}.`
          : `${request.full_name} získá roli organizátora v obci ${request.municipality_name}.`
    Alert.alert(title, message, [
      { text: 'Zpět', style: 'cancel' },
      {
        text: decision === 'reject' ? 'Zamítnout' : 'Schválit',
        style: decision === 'reject' ? 'destructive' : 'default',
        onPress: () => {
          void (async () => {
            setBusyId(request.id)
            try {
              await decideOrganizerRequest(
                request.id,
                decision !== 'reject',
                decision === 'approve-all',
              )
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

  const decideCoOrganizing = (request: PlatformCoOrganizingRequest, approve: boolean) => {
    Alert.alert(
      approve
        ? `Přijmout spolupořádání akce „${request.event_title}“?`
        : `Odmítnout pozvánku na akci „${request.event_title}“?`,
      approve
        ? `Obec ${request.municipality_name} se stane spolupořadatelem a bude moct akci upravovat. Rozhodnutí nejde vrátit.`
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

  const decideEscalated = (request: PlatformEscalatedRow, remove: boolean) => {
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
    return (
      <EmptyState
        title="Žádné čekající žádosti"
        message={
          withoutAdmin.length > 0
            ? 'Všechno je vyřízené. Obce bez správce zatím nic nečeká.'
            : 'Napříč platformou všechno vyřízené.'
        }
      />
    )
  }

  return (
    <View style={styles.wrap}>
      {withoutAdmin.length > 0 ? (
        <View style={styles.notice}>
          <Ionicons name="shield-half-outline" size={18} color={colors.warning} />
          <Text style={styles.noticeText}>
            Obce bez správce: {withoutAdmin.map((municipality) => municipality.name).join(', ')}.
            Jejich žádosti rozhodujete za ně.
          </Text>
        </View>
      ) : null}

      {organizerRequests.length > 0 ? (
        <Section icon="person-add-outline" title="Žádosti organizátorů">
          {organizerRequests.map((request) => {
            const accessOnly = request.kind === VOLUNTEER_ACCESS_KIND
            return (
              <View key={request.id} style={styles.card}>
                <Text style={styles.name}>{request.full_name}</Text>
                <Text style={styles.meta}>
                  {request.municipality_name} · {formatLongDate(request.created_at)}
                </Text>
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
                    {typeLabel(request.organization_type)
                      ? ` · ${typeLabel(request.organization_type)}`
                      : ''}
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
                    label={
                      accessOnly
                        ? 'Povolit přístup'
                        : request.volunteer_access_requested
                          ? 'Jen pořádání'
                          : 'Schválit'
                    }
                    size="sm"
                    variant={
                      request.volunteer_access_requested && !accessOnly
                        ? 'secondary'
                        : 'primary'
                    }
                    disabled={Boolean(busyId)}
                    onPress={() =>
                      decideRole(request, accessOnly ? 'approve-all' : 'approve-role')
                    }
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

      {complaints.length > 0 ? (
        <Section icon="flag-outline" title="Stížnosti na recenze">
          {complaints.map((complaint) => (
            <View key={complaint.id} style={styles.cardWrap}>
              <Text style={styles.municipality}>
                {municipalities.find(
                  (municipality) => municipality.id === complaint.municipality_id,
                )?.name ?? 'Neznámá obec'}
              </Text>
              <ComplaintCard
                complaint={complaint}
                busy={busyId === complaint.id}
                onDecided={load}
                onBusy={(busy) => setBusyId(busy ? complaint.id : null)}
              />
            </View>
          ))}
        </Section>
      ) : null}

      {coOrganizing.length > 0 ? (
        <Section icon="people-circle-outline" title="Pozvánky obci ke spolupořádání">
          {coOrganizing.map((request) => (
            <View key={request.id} style={styles.card}>
              <Text style={styles.name}>{request.event_title}</Text>
              <Text style={styles.meta}>
                {request.municipality_name} · zve {request.requested_by_name} · platí do{' '}
                {formatLongDate(request.expires_at)}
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
              <Text style={styles.meta}>
                {request.municipality_name} · rozhodněte do {formatLongDate(request.expires_at)}
              </Text>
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

const styles = StyleSheet.create({
  wrap: { gap: spacing.xl },
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.warningPale,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  noticeText: { flex: 1, fontSize: fontSize.sm, color: colors.warning, lineHeight: 19 },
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
  cardWrap: { gap: 4 },
  municipality: {
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: colors.inkMuted,
    paddingHorizontal: spacing.xs,
  },
  name: { fontSize: fontSize.sm, fontWeight: '800', color: colors.ink },
  meta: { fontSize: fontSize.xs, color: colors.inkMuted },
  body: { fontSize: fontSize.sm, color: colors.ink, lineHeight: 20 },
  strong: { fontWeight: '700' },
  reason: {
    fontSize: fontSize.sm,
    color: colors.ink,
    lineHeight: 20,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  buttonRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  flexButton: { flex: 1 },
})
