import { Ionicons } from '@expo/vector-icons'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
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
import {
  inviteIntoPool,
  loadPoolInvitations,
  withdrawPoolInvitation,
  type PoolInvitationRow,
  type PoolInvitationStatus,
} from '@/lib/admin'
import { formatLongDate } from '@/lib/format'
import { colors, fontSize, radius, spacing } from '@/theme'

const MESSAGE_MAX_LENGTH = 300

const STATUS_LABELS: Record<PoolInvitationStatus, string> = {
  pending: 'Čeká na odpověď',
  accepted: 'Přijal(a)',
  declined: 'Odmítl(a)',
  withdrawn: 'Staženo',
}

type Candidate = { user_id: string; full_name: string }

/** "Pozvat do poolu" — the obec's admin asks a resident to join the volunteer pool. They join
 * themselves (what they help with, how they may be reached) or say no; the admin sees the answer
 * here. */
export function PoolInvitationsCard({ municipalityId }: { municipalityId: string }) {
  const [query, setQuery] = useState('')
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [invitations, setInvitations] = useState<PoolInvitationRow[]>([])
  const [loading, setLoading] = useState(true)
  const [inviting, setInviting] = useState<Candidate | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const latestLoad = useRef(0)

  const load = useCallback(
    async (q: string) => {
      const request = ++latestLoad.current
      try {
        const data = await loadPoolInvitations(municipalityId, q.trim())
        if (request !== latestLoad.current) return
        setCandidates(data.candidates ?? [])
        setInvitations(data.invitations ?? [])
      } catch {
        if (request !== latestLoad.current) return
        setCandidates([])
      } finally {
        if (request === latestLoad.current) setLoading(false)
      }
    },
    [municipalityId],
  )

  // Searched as the admin types, a moment after they stop.
  useEffect(() => {
    setLoading(true)
    const timer = setTimeout(() => void load(query), 250)
    return () => clearTimeout(timer)
  }, [load, query])

  const send = async () => {
    if (!inviting) return
    setBusy(true)
    try {
      await inviteIntoPool(inviting.user_id, municipalityId, message)
      setInviting(null)
      setMessage('')
      await load(query)
    } catch (cause) {
      Alert.alert(
        'Pozvánku se nepodařilo odeslat',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setBusy(false)
    }
  }

  const withdraw = (row: PoolInvitationRow) => {
    Alert.alert(
      `Stáhnout pozvánku pro ${row.full_name}?`,
      'Pozvánka do poolu dobrovolníků přestane platit. Pozvat můžete později znovu.',
      [
        { text: 'Ponechat', style: 'cancel' },
        {
          text: 'Stáhnout pozvánku',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusy(true)
              try {
                await withdrawPoolInvitation(row.id)
                await load(query)
              } catch (cause) {
                Alert.alert(
                  'Pozvánku se nepodařilo stáhnout',
                  cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
                )
              } finally {
                setBusy(false)
              }
            })()
          },
        },
      ],
    )
  }

  const searching = query.trim().length >= 2

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.iconCircle}>
          <Ionicons name="mail-outline" size={18} color={colors.purpleDark} />
        </View>
        <View style={styles.headerText}>
          <Text style={styles.title}>Pozvat do poolu</Text>
          <Text style={styles.description}>
            Pozvěte obyvatele obce mezi dobrovolníky. Do poolu se pak přidá sám — vybere, s čím
            pomůže a jak ho pořadatelé mohou oslovit — nebo pozvánku odmítne.
          </Text>
        </View>
      </View>

      <View style={styles.searchRow}>
        <Ionicons name="search-outline" size={18} color={colors.inkMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Hledat obyvatele podle jména…"
          placeholderTextColor={colors.inkFaint}
          autoCapitalize="none"
          style={styles.searchInput}
        />
        {loading ? <ActivityIndicator size="small" color={colors.purple} /> : null}
      </View>

      {searching ? (
        candidates.length === 0 ? (
          <Text style={styles.mutedCenter}>
            {loading
              ? ''
              : 'Nikoho takového k pozvání nevidíme — je už v poolu, pozvaný, nebo nebydlí v obci.'}
          </Text>
        ) : (
          <View style={styles.list}>
            {candidates.map((candidate) => (
              <View key={candidate.user_id} style={styles.candidateRow}>
                <Text style={styles.candidateName} numberOfLines={1}>
                  {candidate.full_name}
                </Text>
                <Button
                  label="Pozvat"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onPress={() => {
                    setMessage('')
                    setInviting(candidate)
                  }}
                />
              </View>
            ))}
          </View>
        )
      ) : null}

      {invitations.length > 0 ? (
        <View style={styles.list}>
          <Text style={styles.sectionLabel}>Pozvánky</Text>
          {invitations.map((row) => (
            <View key={row.id} style={styles.invitationRow}>
              <View style={styles.invitationText}>
                <Text style={styles.candidateName} numberOfLines={1}>
                  {row.full_name}
                </Text>
                <Text style={styles.meta}>{formatLongDate(row.created_at)}</Text>
              </View>
              <Chip
                label={STATUS_LABELS[row.status]}
                tone={row.status === 'accepted' ? 'success' : 'neutral'}
              />
              {row.status === 'pending' ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Stáhnout pozvánku pro ${row.full_name}`}
                  disabled={busy}
                  hitSlop={6}
                  onPress={() => withdraw(row)}
                  style={styles.withdrawButton}
                >
                  <Ionicons name="close" size={18} color={colors.inkMuted} />
                </Pressable>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      <Modal
        visible={inviting !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!busy) setInviting(null)
        }}
      >
        <View style={styles.overlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Pozvat {inviting?.full_name} do poolu</Text>
            <Text style={styles.description}>
              Dostane oznámení a e-mail. Do poolu se přidá jen sám, když bude chtít.
            </Text>
            <Text style={styles.label}>Vzkaz (nepovinné)</Text>
            <TextInput
              value={message}
              onChangeText={setMessage}
              placeholder="Např. Hledáme řidiče na odvozy seniorů k lékaři."
              placeholderTextColor={colors.inkFaint}
              multiline
              maxLength={MESSAGE_MAX_LENGTH}
              style={styles.messageInput}
            />
            <View style={styles.actions}>
              <Button
                label="Zrušit"
                variant="ghost"
                size="sm"
                disabled={busy}
                onPress={() => setInviting(null)}
                style={styles.flexButton}
              />
              <Button
                label="Poslat pozvánku"
                size="sm"
                loading={busy}
                onPress={() => void send()}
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
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.purplePale,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: { flex: 1, gap: 3 },
  title: { fontSize: fontSize.md, fontWeight: '800', color: colors.ink },
  description: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    minHeight: 44,
  },
  searchInput: { flex: 1, fontSize: fontSize.sm, color: colors.ink, paddingVertical: 8 },
  list: { gap: spacing.sm },
  sectionLabel: { fontSize: fontSize.xs, fontWeight: '800', color: colors.inkMuted },
  candidateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    paddingVertical: spacing.xs,
  },
  candidateName: { flex: 1, fontSize: fontSize.sm, fontWeight: '700', color: colors.ink },
  invitationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  invitationText: { flex: 1, gap: 1 },
  meta: { fontSize: fontSize.xs, color: colors.inkMuted },
  withdrawButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mutedCenter: {
    fontSize: fontSize.sm,
    color: colors.inkMuted,
    textAlign: 'center',
    paddingVertical: spacing.sm,
  },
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
    gap: spacing.sm,
  },
  modalTitle: { fontSize: fontSize.lg, fontWeight: '800', color: colors.ink },
  label: { fontSize: fontSize.xs, fontWeight: '700', color: colors.inkMuted },
  messageInput: {
    minHeight: 88,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    fontSize: fontSize.sm,
    color: colors.ink,
    textAlignVertical: 'top',
  },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  flexButton: { flex: 1 },
})
