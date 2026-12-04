import { Ionicons } from '@expo/vector-icons'
import { useEffect, useState } from 'react'
import { Alert, Pressable, StyleSheet, Switch, Text, View } from 'react-native'

import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import {
  loadOrganizers,
  loadRunningEventsOfOrganizer,
  revokeOrganizerRole,
  setOrganizerVolunteerAccess,
  type OrganizerRoleRow,
  type RunningOrganizerEvent,
} from '@/lib/admin'
import { formatLongDate } from '@/lib/format'
import { colors, fontSize, radius, spacing } from '@/theme'

/** The obec's organizers — who may found events and who of them reaches its volunteer pool. */
export function AdminOrganizers({ municipalityId }: { municipalityId: string }) {
  const [organizers, setOrganizers] = useState<OrganizerRoleRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    try {
      setOrganizers(await loadOrganizers(municipalityId))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [municipalityId])

  const changeVolunteerAccess = async (organizer: OrganizerRoleRow, next: boolean) => {
    setBusyId(organizer.id)
    try {
      await setOrganizerVolunteerAccess(organizer.id, next)
      setOrganizers((current) =>
        current.map((row) =>
          row.id === organizer.id ? { ...row, volunteer_access: next } : row,
        ),
      )
    } catch (cause) {
      Alert.alert(
        'Přístup se nepodařilo změnit',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setBusyId(null)
    }
  }

  const revoke = async (organizer: OrganizerRoleRow) => {
    setBusyId(organizer.id)
    let running: RunningOrganizerEvent[] = []
    try {
      running = await loadRunningEventsOfOrganizer(organizer.id)
    } catch (cause) {
      setBusyId(null)
      Alert.alert(
        'Nepodařilo se zjistit akce organizátora',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
      return
    } finally {
      setBusyId(null)
    }

    if (running.length > 0) {
      Alert.alert(
        'Roli teď odebrat nejde',
        `${organizer.full_name} má v obci rozjeté akce:\n\n${running
          .map((event) => `• ${event.title} (${formatLongDate(event.date_time)})`)
          .join('\n')}\n\nRoli mu půjde odebrat, až proběhnou, nebo když se zruší.`,
      )
      return
    }

    Alert.alert(
      `Odebrat roli organizátora – ${organizer.full_name}?`,
      'Nové akce v obci už zakládat nebude a zmizí z přehledu organizátorů. Dozví se to oznámením.',
      [
        { text: 'Zpět', style: 'cancel' },
        {
          text: 'Odebrat roli',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusyId(organizer.id)
              try {
                await revokeOrganizerRole(organizer.id)
                await load()
              } catch (cause) {
                Alert.alert(
                  'Roli se nepodařilo odebrat',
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

  if (loading) return <EmptyState title="Načítám organizátory…" message="Chvíli prosím." />

  if (organizers.length === 0) {
    return (
      <EmptyState
        title="Obec zatím nemá organizátory"
        message="Až někdo požádá o roli organizátora a vy ji schválíte, objeví se tady."
      />
    )
  }

  return (
    <View style={styles.wrap}>
      {organizers.map((organizer) => (
        <View key={organizer.id} style={styles.card}>
          <View style={styles.main}>
            <Text style={styles.name}>{organizer.full_name}</Text>
            {organizer.organization_name && organizer.organization_name !== organizer.full_name ? (
              <Text style={styles.meta}>{organizer.organization_name}</Text>
            ) : null}
          </View>

          <View style={styles.volunteerRow}>
            <Ionicons name="hand-left-outline" size={16} color={colors.inkMuted} />
            <Text style={styles.volunteerLabel}>Dobrovolníci</Text>
            <Switch
              accessibilityLabel={`Přístup k dobrovolníkům – ${organizer.full_name}`}
              value={organizer.volunteer_access}
              disabled={busyId === organizer.id}
              onValueChange={(next) => void changeVolunteerAccess(organizer, next)}
              trackColor={{ true: colors.purpleLight, false: colors.borderStrong }}
              thumbColor={organizer.volunteer_access ? colors.purple : '#FFFFFF'}
            />
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Odebrat roli organizátora – ${organizer.full_name}`}
            disabled={busyId === organizer.id}
            onPress={() => void revoke(organizer)}
            style={({ pressed }) => [styles.revoke, pressed && styles.revokePressed]}
          >
            <Ionicons name="close-circle-outline" size={16} color={colors.danger} />
            <Text style={styles.revokeText}>Odebrat roli</Text>
          </Pressable>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  main: { gap: 1 },
  name: { fontSize: fontSize.sm, fontWeight: '800', color: colors.ink },
  meta: { fontSize: fontSize.xs, color: colors.inkMuted },
  volunteerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  volunteerLabel: { flex: 1, fontSize: fontSize.xs, color: colors.inkMuted },
  revoke: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    minHeight: 38,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.dangerPale,
    backgroundColor: colors.dangerPale,
  },
  revokePressed: { opacity: 0.75 },
  revokeText: { fontSize: fontSize.sm, fontWeight: '700', color: colors.danger },
})
