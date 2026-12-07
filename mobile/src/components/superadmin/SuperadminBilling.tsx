import { Ionicons } from '@expo/vector-icons'
import { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'

import { Button } from '@/components/Button'
import { Chip } from '@/components/Chip'
import { EmptyState } from '@/components/EmptyState'
import {
  confirmSuperAdminErasure,
  loadSuperAdminBilling,
  loadSuperAdminBillingDetail,
  takeSuperAdminSnapshot,
  withdrawSuperAdminErasure,
  type BillingStatus,
  type SuperAdminBillingDetail,
  type SuperAdminBillingRow,
} from '@/lib/superadmin'
import { formatDate } from '@/lib/format'
import { colors, fontSize, radius, spacing } from '@/theme'

const STATUS_LABELS: Record<BillingStatus, string> = {
  active: 'Aktivní',
  read_only: 'Jen pro čtení',
  suspended: 'Pozastaveno',
  terminated: 'Ukončeno',
}

const statusTone = (status: BillingStatus) =>
  ({
    active: 'success',
    read_only: 'warning',
    suspended: 'danger',
    terminated: 'danger',
  } as const)[status]

/** Superadmin fakturace: tutte obce s jejich licencí, SMS a škrabáním — plus detail jedné obce
 * se snímkem aktivních uživatelů a potvrzením/odvoláním smazání. */
export function SuperadminBilling() {
  const [month, setMonth] = useState<string | null>(null)
  const [overview, setOverview] = useState<{ month: string; rows: SuperAdminBillingRow[] } | null>(null)
  const [detail, setDetail] = useState<SuperAdminBillingDetail | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [detailName, setDetailName] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setError(null)
      const loaded = await loadSuperAdminBilling(month ?? undefined)
      setOverview(loaded)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Přehled fakturace se nepodařilo načíst.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [month])

  useEffect(() => {
    void load()
  }, [load])

  const currentMonth = () => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  }

  const prevMonth = () => {
    if (!month) return currentMonth()
    const [y, m] = month.split('-').map(Number)
    if (y === undefined || m === undefined) return currentMonth()
    const d = new Date(y, m - 2, 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  }

  const nextMonth = () => {
    if (!month) return null
    const [y, m] = month.split('-').map(Number)
    if (y === undefined || m === undefined) return null
    const d = new Date(y, m, 1)
    const now = new Date()
    if (d >= new Date(now.getFullYear(), now.getMonth(), 1)) return null
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  }

  const openDetail = (id: string, name: string) => {
    setDetailId(id)
    setDetailName(name)
    setDetail(null)
  }

  const closeDetail = () => {
    setDetailId(null)
    setDetail(null)
    setDetailName('')
  }

  const takeSnapshot = async (municipalityId: string) => {
    setBusyId(municipalityId)
    try {
      const snapshot = await takeSuperAdminSnapshot(municipalityId)
      Alert.alert(
        'Snímek uložen',
        `${snapshot.active_users} aktivních uživatelů za ${snapshot.month}.`,
      )
      void load()
    } catch (cause) {
      Alert.alert(
        'Snímek se nepodařilo uložit',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setBusyId(null)
    }
  }

  const confirmErasure = async (municipalityId: string, name: string) => {
    setBusyId(municipalityId)
    try {
      await confirmSuperAdminErasure(municipalityId, name)
      Alert.alert('Potvrzeno', 'Obec je označená k trvalému smazání při příštím nočním běhu.')
      void load()
    } catch (cause) {
      Alert.alert(
        'Potvrzení se nepodařilo uložit',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setBusyId(null)
    }
  }

  const withdrawErasure = async (municipalityId: string) => {
    Alert.alert(
      'Odvolat smazání?',
      'Obec zůstane v režimu Ukončeno, ale už nebude označená k trvalému smazání.',
      [
        { text: 'Zpět', style: 'cancel' },
        {
          text: 'Odvolat',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusyId(municipalityId)
              try {
                await withdrawSuperAdminErasure(municipalityId)
                Alert.alert('Odvoláno', 'Smazání obce je odvoláno.')
                void load()
              } catch (cause) {
                Alert.alert(
                  'Odvolání se nepodařilo',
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
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={colors.purple} />
        <Text style={styles.muted}>Načítám fakturaci…</Text>
      </View>
    )
  }

  if (!overview) {
    return <EmptyState title="Nepodařilo se načíst fakturaci" message={error ?? ''} />
  }

  const rows = overview.rows

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={() => void load()} />
      }
    >
      <View style={styles.monthBar}>
        <Pressable
          accessibilityRole="button"
          onPress={() => setMonth(prevMonth())}
          disabled={!month}
          hitSlop={8}
          style={styles.monthButton}
        >
          <Ionicons name="chevron-back-outline" size={22} color={colors.inkMuted} />
        </Pressable>
        <Text style={styles.monthTitle}>
          {month ?? currentMonth()}
          {month ? ` (${formatCzechMonth(month)})` : 'běžný měsíc'}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => setMonth(nextMonth())}
          disabled={!nextMonth()}
          hitSlop={8}
          style={styles.monthButton}
        >
          <Ionicons name="chevron-forward-outline" size={22} color={colors.inkMuted} />
        </Pressable>
      </View>

      {rows.length === 0 ? (
        <EmptyState title="Žádné obce" message="V tomto měsíci ještě žádná obec nemá fakturaci." />
      ) : (
        <View style={styles.list}>
          {rows.map((row) => (
            <Pressable
              key={row.municipality_id}
              accessibilityRole="button"
              onPress={() => openDetail(String(row.municipality_id), row.name)}
              style={styles.row}
            >
              <View style={styles.rowText}>
                <Text style={styles.rowName}>{row.name}</Text>
                <Text style={styles.rowMeta}>
                  {row.population != null ? `${row.population} obyvatel` : '—'} ·{' '}
                  {row.active_users} aktivních uživatelů
                </Text>
              </View>
              <Chip
                label={STATUS_LABELS[row.billing_status as BillingStatus]}
                tone={statusTone(row.billing_status as BillingStatus)}
              />
              <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
            </Pressable>
          ))}
        </View>
      )}

      {detailId ? (
        <SuperadminBillingDetailView
          municipalityId={detailId}
          municipalityName={detailName}
          detail={detail}
          loading={detail === null}
          onClose={closeDetail}
          onRefresh={load}
          onTakeSnapshot={takeSnapshot}
          onConfirmErasure={confirmErasure}
          onWithdrawErasure={withdrawErasure}
          busyId={busyId}
          setBusyId={setBusyId}
        />
      ) : null}
    </ScrollView>
  )
}

/** Detail jedné obce: nastavení licence, snímek uživatelů, zdroje, běhy, audit, smazání. */
function SuperadminBillingDetailView({
  municipalityId,
  municipalityName,
  detail,
  loading,
  onClose,
  onRefresh,
  onTakeSnapshot,
  onConfirmErasure,
  onWithdrawErasure,
  busyId,
  setBusyId,
}: {
  municipalityId: string
  municipalityName: string
  detail: SuperAdminBillingDetail | null
  loading: boolean
  onClose: () => void
  onRefresh: () => void
  onTakeSnapshot: (id: string) => void
  onConfirmErasure: (id: string, name: string) => void
  onWithdrawErasure: (id: string) => void
  busyId: string | null
  setBusyId: (id: string | null) => void
}) {
  const [erasureName, setErasureName] = useState('')

  if (loading) {
    return (
      <View style={styles.detailSheet}>
        <View style={styles.detailHeader}>
          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            hitSlop={8}
            style={styles.closeButton}
          >
            <Ionicons name="close" size={22} color={colors.ink} />
          </Pressable>
          <Text style={styles.detailTitle}>Načítám obec…</Text>
        </View>
        <View style={styles.detailBody}>
          <ActivityIndicator color={colors.purple} />
        </View>
      </View>
    )
  }

  if (!detail) return null

  const s = detail.settings
  const terminated = s.billing_status === 'terminated'
  const confirmed = detail.erasure_confirmed

  return (
    <View style={styles.detailSheet}>
      <View style={styles.detailHeader}>
        <Pressable
          accessibilityRole="button"
          onPress={onClose}
          hitSlop={8}
          style={styles.closeButton}
        >
          <Ionicons name="close" size={22} color={colors.ink} />
        </Pressable>
        <Text style={styles.detailTitle}>{municipalityName}</Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.detailBody}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={false} onRefresh={onRefresh} />}
      >
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Licence a smlouva</Text>
          <DetailRow label="Stav licence" value={STATUS_LABELS[s.billing_status as BillingStatus]} />
          <DetailRow label="Období licence" value={licencePeriod(s)} />
          <DetailRow label="Zaplaceno do" value={s.licence.paid_until ?? '—'} />
          {s.licence.population != null ? (
            <DetailRow label="Obyvatelé (ČSÚ)" value={`${s.licence.population} (${s.licence.population_year ?? '—'})`} />
          ) : null}
          <DetailRow label="Členství (tier)" value={s.licence.tier != null ? String(s.licence.tier) : '—'} />
          {s.licence.in_trial ? (
            <DetailRow label="Zkušební doba" value={`do ${formatDate(s.licence.trial_ends_at ?? '')}`} />
          ) : null}
          <DetailRow label="Cena ročně" value={priceCzk(s.licence.yearly_price_czk)} />
          {s.licence.below_floor ? (
            <DetailRow label="Poznámka" value="Pod podlahovou cenou — výjimka." />
          ) : null}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>SMS a import</Text>
          <DetailRow label="SMS balíček" value={s.sms.package.toUpperCase()} />
          <DetailRow label="SMS quota" value={String(s.sms.quota)} />
          <DetailRow label="SMS použito" value={String(s.sms.used_parts)} />
          <DetailRow label="SMS přetýkání" value={String(s.sms.overage_parts)} />
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Aktivní uživatelé — snímek</Text>
          <Text style={styles.muted}>
            Počítá se jako aktivní, kdo se přihlásil nebo přihlásil na akci za posledních 90 dnů.
          </Text>
          {detail.snapshots.length === 0 ? (
            <Text style={styles.muted}>Zatím žádný snímek.</Text>
          ) : (
            detail.snapshots.map((snap) => (
              <View key={snap.month} style={styles.snapshotRow}>
                <Text style={styles.snapshotMonth}>{snap.month}</Text>
                <Text style={styles.snapshotCount}>{snap.active_users} uživatelů</Text>
                <Text style={styles.snapshotBy}>
                  {snap.by_hand ? 'ručně superadministrem' : 'noční běh'}
                </Text>
              </View>
            ))
          )}
          <Button
            label="Pořídit snímek teď"
            icon="refresh-outline"
            size="sm"
            variant="secondary"
            loading={busyId === municipalityId}
            disabled={busyId === municipalityId}
            onPress={() => void onTakeSnapshot(municipalityId)}
          />
        </View>

        {detail.sources.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Zdroje importu</Text>
            {detail.sources.map((source) => (
              <View key={source.id} style={styles.sourceRow}>
                <Text style={styles.sourceLabel}>{source.label}</Text>
                <Text style={styles.sourceMeta}>
                  {source.enabled ? 'Povoleno' : 'Vypnuto'} ·{' '}
                  {source.last_run_at ? formatDate(source.last_run_at) : 'Ještě nenačteno'}
                  {source.last_error ? ` — ${source.last_error}` : ''}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {detail.runs.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Poslední běhy importu</Text>
            {detail.runs.map((run) => (
              <View key={run.id} style={styles.runRow}>
                <Text style={styles.runTitle}>{run.source ?? 'Ruční import'}</Text>
                <Text style={styles.runMeta}>
                  {run.status} · {run.found} nalezeno, {run.created} převzato · {formatDate(run.started_at)}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {detail.audit.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Změny fakturace (audit)</Text>
            {detail.audit.map((entry) => (
              <View key={entry.id} style={styles.auditRow}>
                <Text style={styles.auditMeta}>{entry.at} · {entry.actor ?? 'systém'}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {terminated ? (
          <View style={styles.erasureSection}>
            <Text style={styles.sectionTitle}>Trvalé smazání obce</Text>
            <Text style={styles.muted}>
              Potvrzení smazání je jednosměrné — po nočním běhu se údaje obce trvale smažou.
              Stáhněte si je dříve v Nastavení obce (Všechna data obce).
            </Text>
            <Text style={styles.label}>Potvrďte přesný název obce:</Text>
            <TextInputStyled
              value={erasureName}
              onChangeText={setErasureName}
              placeholder={municipalityName}
            />
            {confirmed ? (
              <Text style={styles.confirmedText}>
                Potvrzeno — obec bude smazána při příštím nočním běhu.
              </Text>
            ) : (
              <Button
                label="Potvrdit smazání obce"
                variant="danger"
                size="sm"
                loading={busyId === municipalityId}
                disabled={busyId === municipalityId || erasureName.trim() !== municipalityName.trim()}
                onPress={() => void onConfirmErasure(municipalityId, erasureName.trim())}
              />
            )}
            <Button
              label={confirmed ? 'Odvolat potvrzení' : ''}
              variant="ghost"
              size="sm"
              loading={busyId === municipalityId}
              disabled={!confirmed || busyId === municipalityId}
              onPress={() => (confirmed ? void onWithdrawErasure(municipalityId) : undefined)}
            />
          </View>
        ) : null}
      </ScrollView>
    </View>
  )
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailRowLabel}>{label}</Text>
      <Text style={styles.detailRowValue} numberOfLines={1} ellipsizeMode="tail">
        {value}
      </Text>
    </View>
  )
}

function TextInputStyled({ value, onChangeText, placeholder }: { value: string; onChangeText: (text: string) => void; placeholder: string }) {
  return (
    <TextInput
      style={styles.textInput}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={colors.inkFaint}
      autoCapitalize="words"
    />
  )
}

function licencePeriod(s: SuperAdminBillingDetail['settings']) {
  const { period_start, period_end } = s.licence
  if (!period_start || !period_end) return '—'
  return `${formatDate(period_start)} – ${formatDate(period_end)}`
}

function priceCzk(value: number | null) {
  if (value == null) return '—'
  return `${value.toLocaleString('cs-CZ')} Kč`
}

function formatCzechMonth(month: string): string {
  const parts = month.split('-')
  const y = Number(parts[0])
  const m = Number(parts[1])
  if (!y || !m) return month
  const names = [
    'leden', 'únor', 'březen', 'duben', 'květen', 'červen',
    'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec',
  ]
  return `${names[m - 1]} ${y}`
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl, gap: spacing.lg },
  loading: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl },
  muted: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 19 },
  monthBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.sm },
  monthButton: { padding: spacing.xs },
  monthTitle: { fontSize: fontSize.md, fontWeight: '800', color: colors.ink, textAlign: 'center' },
  list: { gap: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  rowText: { flex: 1, gap: 2 },
  rowName: { fontSize: fontSize.sm, fontWeight: '800', color: colors.ink },
  rowMeta: { fontSize: fontSize.xs, color: colors.inkMuted },
  detailSheet: { flex: 1, backgroundColor: colors.background },
  detailHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.lg },
  closeButton: { padding: spacing.xs },
  detailTitle: { flex: 1, fontSize: fontSize.lg, fontWeight: '800', color: colors.ink },
  detailBody: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl, gap: spacing.md },
  section: { gap: spacing.sm },
  sectionTitle: { fontSize: fontSize.sm, fontWeight: '800', color: colors.inkMuted, marginTop: spacing.xs },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
  detailRowLabel: { fontSize: fontSize.sm, color: colors.inkMuted },
  detailRowValue: { fontSize: fontSize.sm, fontWeight: '700', color: colors.ink, flex: 1, textAlign: 'right', maxWidth: '60%' },
  snapshotRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
  snapshotMonth: { fontSize: fontSize.sm, fontWeight: '700', color: colors.ink },
  snapshotCount: { fontSize: fontSize.sm, color: colors.inkMuted },
  snapshotBy: { fontSize: fontSize.xs, color: colors.inkFaint },
  sourceRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4, borderTopWidth: 1, borderTopColor: colors.surfaceMuted },
  sourceLabel: { fontSize: fontSize.sm, fontWeight: '700', color: colors.ink },
  sourceMeta: { fontSize: fontSize.xs, color: colors.inkMuted },
  runRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4, borderTopWidth: 1, borderTopColor: colors.surfaceMuted },
  runTitle: { fontSize: fontSize.sm, fontWeight: '700', color: colors.ink },
  runMeta: { fontSize: fontSize.xs, color: colors.inkMuted },
  auditRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4, borderTopWidth: 1, borderTopColor: colors.surfaceMuted },
  auditMeta: { fontSize: fontSize.xs, color: colors.inkMuted },
  erasureSection: { marginTop: spacing.lg, backgroundColor: colors.dangerPale, borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm },
  confirmedText: { fontSize: fontSize.sm, color: colors.danger, fontWeight: '700' },
  label: { fontSize: fontSize.sm, fontWeight: '700', color: colors.inkMuted, marginTop: spacing.xs },
  textInput: {
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    fontSize: fontSize.sm,
    color: colors.ink,
  },
})
