import { Ionicons } from '@expo/vector-icons'
import { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'

import { Button } from '@/components/Button'
import { Chip } from '@/components/Chip'
import { EmptyState } from '@/components/EmptyState'
import {
  loadSuperAdminAuditLog,
  runSuperAdminComplianceCheck,
  sendSuperAdminOpsAlertTest,
  type SuperAdminAuditFilters,
  type SuperAdminAuditRow,
} from '@/lib/superadmin'
import { formatDate, formatLongDate } from '@/lib/format'
import { colors, fontSize, radius, spacing } from '@/theme'

const OUTCOME_LABELS: Record<string, string> = {
  success: 'Úspěch',
  failure: 'Chyba',
}

/** Superadmin auditní log: filtrovatelný seznam změn po platformě, každé načtení samo zanesené. */
export function SuperadminAudit() {
  const [filters, setFilters] = useState<SuperAdminAuditFilters>({})
  const [rows, setRows] = useState<SuperAdminAuditRow[]>([])
  const [totalDocs, setTotalDocs] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setError(null)
      const result = await loadSuperAdminAuditLog(filters, page)
      setRows(result.rows)
      setTotalDocs(result.total_docs)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Auditní log se nepodařilo načíst.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [filters, page])

  const setFilter = (key: keyof SuperAdminAuditFilters, value: string) => {
    setFilters((current) => {
      const next = { ...current } as SuperAdminAuditFilters
      if (value === '') delete next[key]
      else next[key] = value as any
      return next
    })
    setPage(1)
  }

  useEffect(() => {
    void load()
  }, [load])

  const exportCsv = async () => {
    const params = new URLSearchParams({ format: 'csv', page: '1', limit: '10000' })
    if (filters.action) params.set('action', filters.action)
    if (filters.actor) params.set('actor', filters.actor)
    if (filters.municipality) params.set('municipality', filters.municipality)
    if (filters.target) params.set('target', filters.target)
    if (filters.outcome) params.set('outcome', filters.outcome)
    if (filters.from) params.set('from', filters.from)
    if (filters.to) params.set('to', filters.to)
    const url = `${process.env.EXPO_PUBLIC_API_ORIGIN || 'https://app.lonvita.cz'}/api/superadmin/audit-log?${params.toString()}`
    try {
      await Share.share({ message: 'Auditní log Lonvity – CSV', url })
    } catch {
      await Linking.openURL(url).catch(() => {})
    }
  }

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={() => void load()} />
      }
    >
      <View style={styles.filters}>
        <TextInput
          style={styles.filterInput}
          value={filters.action ?? ''}
          onChangeText={(value) => setFilter('action', value)}
          placeholder="Akce (obsahuje)"
          placeholderTextColor={colors.inkFaint}
        />
        <TextInput
          style={styles.filterInput}
          value={filters.actor ?? ''}
          onChangeText={(value) => setFilter('actor', value)}
          placeholder="Kdo (e-mail)"
          placeholderTextColor={colors.inkFaint}
        />
        <TextInput
          style={styles.filterInput}
          value={filters.from ?? ''}
          onChangeText={(value) => setFilter('from', value)}
          placeholder="Od (RRRR-MM-DD)"
          placeholderTextColor={colors.inkFaint}
        />
        <TextInput
          style={styles.filterInput}
          value={filters.to ?? ''}
          onChangeText={(value) => setFilter('to', value)}
          placeholder="Do (RRRR-MM-DD)"
          placeholderTextColor={colors.inkFaint}
        />
      </View>

      {error ? (
        <EmptyState title="Nepodařilo se načíst audit" message={error ?? ''} />
      ) : loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={colors.purple} />
          <Text style={styles.muted}>Načítám auditní log…</Text>
        </View>
      ) : rows.length === 0 ? (
        <EmptyState title="Žádné záznamy" message="V daném filtru není co zobrazit." />
      ) : (
        <>
          <View style={styles.toolbar}>
            <Text style={styles.toolbarText}>
              {totalDocs === 1 ? '1 záznam' : `${totalDocs} záznamů`}
              {rows.length < totalDocs ? ` (zobrazeno ${rows.length})` : ''}
            </Text>
            <Button
              label="CSV"
              icon="share-outline"
              size="sm"
              variant="ghost"
              onPress={() => void exportCsv()}
            />
          </View>
          <View style={styles.list}>
            {rows.map((row) => (
              <View key={row.id} style={styles.row}>
                <View style={styles.rowText}>
                  <Text style={styles.rowAction}>{row.action}</Text>
                  <Text style={styles.rowMeta}>
                    {formatLongDate(row.at)} · {OUTCOME_LABELS[row.outcome as keyof typeof OUTCOME_LABELS] ?? row.outcome}
                  </Text>
                  <Text style={styles.rowActor}>{row.actor ?? 'systém'}</Text>
                  {row.municipality ? (
                    <Text style={styles.rowMuni}>Obec {row.municipality}</Text>
                  ) : null}
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} />
              </View>
            ))}
          </View>
          {totalDocs > rows.length ? (
            <Button
              label="Načíst další"
              variant="ghost"
              size="sm"
              onPress={() => setPage((p) => p + 1)}
            />
          ) : null}
        </>
      )}
    </ScrollView>
  )
}

/** Superadmin compliance: jednorázové spuštění noční kontroly předpisů (e-Sbírka). */
export function SuperadminCompliance() {
  const [running, setRunning] = useState(false)
  const [lastRan, setLastRan] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = async () => {
    setRunning(true)
    setError(null)
    try {
      await runSuperAdminComplianceCheck()
      setLastRan(new Date().toISOString())
      Alert.alert('Kontrola spuštěna', 'Noční kontrola předpisů byla zařazena do fronty.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Kontrolu se nepodařilo spustit.')
    } finally {
      setRunning(false)
    }
  }

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Ionicons name="shield-checkmark-outline" size={22} color={colors.purpleDark} />
        <Text style={styles.cardTitle}>Kontrola předpisů (compliance)</Text>
      </View>
      <Text style={styles.description}>
        Spustí okamžitou noční kontrolu e-Sbírky pro všechny sledované předpisy a recenze po
        termínu kontroly. Výsledek se zpracuje na pozadí; každé spuštění je zanesené do auditu.
      </Text>
      <View style={styles.actions}>
        <Button
          label="Zkontrolovat teď"
          icon="refresh-outline"
          loading={running}
          disabled={running}
          onPress={() => void run()}
        />
        {lastRan ? (
          <Text style={styles.muted}>Naposledy spuštěno: {formatLongDate(lastRan)}</Text>
        ) : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
    </View>
  )
}

/** Superadmin ops alert test: otestuje kanál pro provozní alerty (Discord/e-mail). */
export function SuperadminOpsAlert() {
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<{ sent: boolean; configured: { discord: boolean; email: boolean } } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const test = async () => {
    setRunning(true)
    setError(null)
    setResult(null)
    try {
      const response = await sendSuperAdminOpsAlertTest()
      setResult(response)
      if (response.sent) {
        Alert.alert('Testovací alert odeslán', 'Provozní kanál funguje.')
      } else {
        Alert.alert('Alert neodeslán', 'Kanál není nakonfigurován.')
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Test se nepodařilo odeslat.')
    } finally {
      setRunning(false)
    }
  }

  if (!result) {
    return (
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Ionicons name="alert-circle-outline" size={22} color={colors.inkMuted} />
          <Text style={styles.cardTitle}>Test provozních alertů</Text>
        </View>
        <Text style={styles.description}>
          Odešle testovací alert na provozní kanál (Discord webhook nebo e-mail). Ověří, že
          platforma o chybách ví hned.
        </Text>
        <Button
          label="Odeslat testovací alert"
          icon="send-outline"
          loading={running}
          disabled={running}
          onPress={() => void test()}
        />
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
    )
  }

  const { sent, configured } = result
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Ionicons
          name={sent ? 'checkmark-circle-outline' : 'alert-circle-outline'}
          size={22}
          color={sent ? colors.success : colors.warning}
        />
        <Text style={styles.cardTitle}>Test provozních alertů</Text>
      </View>
      <Text style={styles.description}>
        {sent
          ? 'Testovací alert byl odeslán na provozní kanál.'
          : 'Alert se neodeslal — kanál není nastavený.'}
      </Text>
      <View style={styles.configured}>
        <Text style={styles.configuredItem}>
          {configured.discord ? '✓' : '✗'} Discord webhook
        </Text>
        <Text style={styles.configuredItem}>
          {configured.email ? '✓' : '✗'} E-mail
        </Text>
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl, gap: spacing.lg },
  loading: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl },
  muted: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 19 },
  error: { fontSize: fontSize.sm, color: colors.danger },
  filters: { gap: spacing.sm, marginBottom: spacing.sm },
  filterInput: {
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    fontSize: fontSize.sm,
    color: colors.ink,
  },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.xs },
  toolbarText: { fontSize: fontSize.sm, fontWeight: '700', color: colors.ink },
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
  rowAction: { fontSize: fontSize.sm, fontWeight: '800', color: colors.ink },
  rowMeta: { fontSize: fontSize.xs, color: colors.inkMuted },
  rowActor: { fontSize: fontSize.sm, fontWeight: '700', color: colors.ink },
  rowMuni: { fontSize: fontSize.xs, color: colors.inkMuted },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  cardTitle: { fontSize: fontSize.md, fontWeight: '800', color: colors.ink },
  description: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  actions: { gap: spacing.sm, marginTop: spacing.xs },
  configured: { marginTop: spacing.sm, gap: 2 },
  configuredItem: { fontSize: fontSize.sm, color: colors.inkMuted },
})
