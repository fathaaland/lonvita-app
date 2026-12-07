import { Ionicons } from '@expo/vector-icons'
import { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Linking,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native'

import { EmptyState } from '@/components/EmptyState'
import {
  IMPORT_LIMITS,
  importSourceActivity,
  loadImportOverview,
  runImportSource,
  setImportAiEnabled,
  setImportSourceEnabled,
  type ImportOverview,
  type ImportOverviewMunicipality,
  type ImportSourceRow,
} from '@/lib/admin'
import { formatDate, formatTime } from '@/lib/format'
import { colors, fontSize, radius, spacing } from '@/theme'

const POLL_EVERY_MS = 10_000

const whenLabel = (iso: string) => `${formatDate(iso)} ${formatTime(iso)}`
const usd = (value: number) => `$${value.toFixed(2)}`
const errorText = (cause: unknown, fallback: string) =>
  cause instanceof Error && cause.message ? cause.message : fallback

/** Importing events across the platform (docs/import-akci-z-webu.md): the AI switch, and per obec
 * its sources (read now or paused from here), what its AI cost us this month, and what waits for
 * its admins. */
export function SuperadminImport() {
  const [overview, setOverview] = useState<ImportOverview | null>(null)
  const [switching, setSwitching] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setOverview(await loadImportOverview())
    } catch (cause) {
      setNotice(errorText(cause, 'Přehled importu se nepodařilo načíst.'))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const active =
    overview?.municipalities.some((municipality) =>
      municipality.sources.some((source) => importSourceActivity(source)),
    ) ?? false

  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => void load(), POLL_EVERY_MS)
    return () => clearInterval(timer)
  }, [active, load])

  const toggleAi = async (enabled: boolean) => {
    setSwitching(true)
    setNotice(null)
    try {
      await setImportAiEnabled(enabled)
      setNotice(
        enabled
          ? 'AI zpracování je zapnuté.'
          : 'AI zpracování je vypnuté pro všechny obce.',
      )
      await load()
    } catch (cause) {
      setNotice(errorText(cause, 'Nastavení se nepodařilo uložit.'))
    } finally {
      setSwitching(false)
    }
  }

  if (!overview) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={colors.purple} />
        <Text style={styles.muted}>Načítám import…</Text>
      </View>
    )
  }

  const spent = overview.municipalities.reduce(
    (sum, municipality) => sum + municipality.spent_usd,
    0,
  )
  const withImport = overview.municipalities.filter(
    (municipality) =>
      municipality.sources.length > 0 ||
      municipality.spent_usd > 0 ||
      municipality.pending_candidates > 0,
  )
  const rest = overview.municipalities.length - withImport.length

  return (
    <View style={styles.wrap}>
      {notice ? (
        <View style={styles.notice}>
          <Ionicons name="information-circle-outline" size={16} color={colors.purpleDark} />
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      ) : null}

      <View style={styles.card}>
        <View style={styles.aiRow}>
          <View style={styles.iconCircle}>
            <Ionicons name="sparkles-outline" size={18} color={colors.purpleDark} />
          </View>
          <View style={styles.aiText}>
            <Text style={styles.cardTitle}>Zpracování pomocí AI</Text>
            <Text style={styles.description}>
              Vypnuté: weby i ruční importy se čtou jen z kalendářů iCal a strukturovaných dat,
              nic se neplatí. Použijte při výpadku nebo když náklady utíkají.
            </Text>
          </View>
          <Switch
            value={overview.ai_enabled}
            onValueChange={(value) => void toggleAi(value)}
            disabled={switching}
            trackColor={{ false: colors.sand, true: colors.purpleLight }}
            thumbColor={colors.surface}
            accessibilityLabel={
              overview.ai_enabled ? 'Vypnout AI zpracování' : 'Zapnout AI zpracování'
            }
          />
        </View>
        <Text style={styles.total}>
          AI tento měsíc celkem: <Text style={styles.strong}>{usd(spent)}</Text>
          {'  '}
          <Text style={styles.muted}>
            · běh se zastaví nad limitem tokenů (Balíčky a fakturace) · zdroj se po{' '}
            {IMPORT_LIMITS.failuresBeforePause} selháních po sobě sám vypne
          </Text>
        </Text>
      </View>

      {withImport.length === 0 ? (
        <EmptyState
          title="Zatím žádná obec import nepoužívá"
          message="Až obec přidá zdroj nebo spustí ruční import, objeví se tady."
        />
      ) : (
        withImport.map((municipality) => (
          <MunicipalityImport
            key={municipality.id}
            municipality={municipality}
            onChanged={() => void load()}
            setNotice={setNotice}
          />
        ))
      )}

      {rest > 0 ? (
        <Text style={styles.rest}>Obce bez importu: {rest}.</Text>
      ) : null}
    </View>
  )
}

function MunicipalityImport({
  municipality,
  onChanged,
  setNotice,
}: {
  municipality: ImportOverviewMunicipality
  onChanged: () => void
  setNotice: (notice: string) => void
}) {
  const failing = municipality.sources.filter(
    (source) => source.last_error && source.consecutive_failures > 0,
  ).length

  return (
    <View style={styles.card}>
      <View style={styles.muniHeader}>
        <Text style={styles.muniName}>{municipality.name}</Text>
        {municipality.pending_candidates > 0 ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>
              K převzetí: {municipality.pending_candidates}
            </Text>
          </View>
        ) : null}
        {failing > 0 ? (
          <View style={[styles.badge, styles.badgeDanger]}>
            <Ionicons name="warning-outline" size={12} color={colors.danger} />
            <Text style={[styles.badgeText, styles.badgeTextDanger]}>
              {failing} selhávající
            </Text>
          </View>
        ) : null}
      </View>

      <View style={styles.spentRow}>
        <Text style={styles.muted}>AI tento měsíc (náklad pro nás)</Text>
        <Text style={styles.strong}>{usd(municipality.spent_usd)}</Text>
      </View>

      {municipality.sources.length > 0 ? (
        <View style={styles.sources}>
          {municipality.sources.map((source) => (
            <SourceLine
              key={source.id}
              source={source}
              onChanged={onChanged}
              setNotice={setNotice}
            />
          ))}
        </View>
      ) : (
        <Text style={styles.muted}>Žádné zdroje — obec importuje jen ručně.</Text>
      )}
    </View>
  )
}

function SourceLine({
  source,
  onChanged,
  setNotice,
}: {
  source: ImportSourceRow
  onChanged: () => void
  setNotice: (notice: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const activity = importSourceActivity(source)
  const failing = Boolean(source.last_error) && source.consecutive_failures > 0

  const act = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true)
    setNotice('')
    try {
      await action()
      onChanged()
    } catch (cause) {
      setNotice(errorText(cause, fallback))
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={styles.sourceRow}>
      <Ionicons name="globe-outline" size={16} color={colors.inkMuted} style={styles.sourceIcon} />
      <View style={styles.sourceBody}>
        <View style={styles.sourceTop}>
          <Pressable
            accessibilityRole="link"
            onPress={() => void Linking.openURL(source.url).catch(() => {})}
            style={styles.sourceLink}
          >
            <Text style={styles.sourceLabel} numberOfLines={1}>
              {source.label}
            </Text>
          </Pressable>
          {!source.enabled ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>Vypnuto</Text>
            </View>
          ) : null}
          {source.ignore_robots ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>robots.txt</Text>
            </View>
          ) : null}
          {failing ? (
            <View style={[styles.badge, styles.badgeDanger]}>
              <Text style={[styles.badgeText, styles.badgeTextDanger]}>
                {source.consecutive_failures}× selhalo
              </Text>
            </View>
          ) : null}
        </View>

        {activity ? (
          <View style={styles.statusRow}>
            <ActivityIndicator size="small" color={colors.purple} />
            <Text style={styles.statusActive}>
              {activity === 'running' ? 'Prochází se…' : 'Ve frontě…'}
            </Text>
          </View>
        ) : source.last_error ? (
          <Text style={styles.statusError}>
            {source.last_run_at ? `${whenLabel(source.last_run_at)}: ` : ''}
            {source.last_error}
          </Text>
        ) : (
          <Text style={styles.status}>
            {source.last_run_at
              ? `Načteno ${whenLabel(source.last_run_at)}${
                  source.last_found_count != null
                    ? ` — ${source.last_found_count} akcí na stránce`
                    : ''
                }`
              : 'Ještě nenačteno.'}
          </Text>
        )}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Projít teď"
        disabled={busy || !source.enabled || Boolean(activity)}
        hitSlop={6}
        onPress={() =>
          void act(
            () => runImportSource(source.id),
            'Zdroj se nepodařilo spustit.',
          )
        }
        style={[styles.iconButton, (busy || !source.enabled || Boolean(activity)) && styles.faded]}
      >
        <Ionicons name="refresh-outline" size={18} color={colors.inkMuted} />
      </Pressable>
      <Switch
        value={source.enabled}
        disabled={busy}
        onValueChange={(enabled) =>
          void act(
            () => setImportSourceEnabled(source.id, enabled),
            'Zdroj se nepodařilo upravit.',
          )
        }
        trackColor={{ false: colors.sand, true: colors.purpleLight }}
        thumbColor={colors.surface}
        accessibilityLabel={source.enabled ? 'Vypnout zdroj' : 'Zapnout zdroj'}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.md },
  loading: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl },
  muted: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 19 },
  strong: { fontWeight: '700', color: colors.ink },
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.purplePale,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  noticeText: { flex: 1, fontSize: fontSize.sm, color: colors.purpleDark, lineHeight: 19 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  aiRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.purplePale,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aiText: { flex: 1, gap: 2 },
  cardTitle: { fontSize: fontSize.md, fontWeight: '800', color: colors.ink },
  description: { fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 17 },
  total: { fontSize: fontSize.sm, color: colors.ink, lineHeight: 20 },
  rest: { fontSize: fontSize.xs, color: colors.inkMuted },
  muniHeader: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs },
  muniName: { flexGrow: 1, fontSize: fontSize.md, fontWeight: '800', color: colors.ink },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  badgeDanger: { backgroundColor: colors.dangerPale },
  badgeText: { fontSize: fontSize.xs, fontWeight: '700', color: colors.inkMuted },
  badgeTextDanger: { color: colors.danger },
  spentRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  sources: { gap: 2 },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceMuted,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
  sourceIcon: { marginTop: 2 },
  sourceBody: { flex: 1, gap: 2 },
  sourceTop: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs },
  sourceLink: { maxWidth: '100%' },
  sourceLabel: { fontSize: fontSize.sm, fontWeight: '700', color: colors.ink },
  status: { fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 17 },
  statusError: { fontSize: fontSize.xs, color: colors.danger, lineHeight: 17 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  statusActive: { fontSize: fontSize.xs, color: colors.purpleDark, lineHeight: 17 },
  iconButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  faded: { opacity: 0.35 },
})
