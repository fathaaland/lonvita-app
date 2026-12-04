import { Ionicons } from '@expo/vector-icons'
import { StyleSheet, Text, View } from 'react-native'

import { Chip } from '@/components/Chip'
import {
  DASHBOARD_PERIODS,
  PERIOD_LABELS,
  type AdminPeriod,
  type MunicipalityDashboard,
} from '@/lib/admin'
import { formatLongDate } from '@/lib/format'
import { colors, fontSize, radius, spacing } from '@/theme'

type Props = {
  dashboard: MunicipalityDashboard
  period: AdminPeriod
  onPeriodChange: (period: AdminPeriod) => void
}

/** The obec's numbers for one period — the same figures the web draws charts from, laid out as
 * cards a phone can read without horizontal scrolling. */
export function AdminOverview({ dashboard, period, onPeriodChange }: Props) {
  const overview = dashboard.periods[period]
  const { kpis, topEvents, organizers, categories, dayOfWeek } = overview
  const report = dashboard.report

  const percent = (value: number) => `${Math.round(value * 100)} %`
  const busiestDay = dayOfWeek.reduce(
    (best, row) => (row.events > best.events ? row : best),
    dayOfWeek[0] ?? { day: '–', events: 0 },
  )

  return (
    <View style={styles.wrap}>
      <View style={styles.segments}>
        {DASHBOARD_PERIODS.map((option) => {
          const active = option.value === period
          return (
            <Text
              key={option.value}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => onPeriodChange(option.value)}
              style={[styles.segment, active && styles.segmentActive]}
            >
              {option.label}
            </Text>
          )
        })}
      </View>

      <Text style={styles.periodLabel}>Přehled za {PERIOD_LABELS[period]}</Text>

      <View style={styles.grid}>
        <Stat
          icon="calendar-outline"
          label="Akce"
          value={String(kpis.eventsTotal)}
          hint={`${kpis.eventsUpcoming} nadchází · ${kpis.eventsPast} proběhlo`}
        />
        <Stat
          icon="people-outline"
          label="Potvrzení účastníci"
          value={String(kpis.approvedRegs)}
          hint={`${kpis.pendingRegs} čeká na schválení`}
        />
        <Stat
          icon="person-add-outline"
          label="Aktivní účastníci"
          value={String(kpis.activeUsers30d)}
          hint={`${kpis.newUsers30d} nových za 30 dní`}
        />
        <Stat
          icon="megaphone-outline"
          label="Aktivní organizátoři"
          value={String(kpis.activeOrganizers)}
          hint={`${kpis.avgEventsPerActive.toLocaleString('cs-CZ', { maximumFractionDigits: 1 })} akce na organizátora`}
        />
        <Stat
          icon="trending-up-outline"
          label="Naplněnost"
          value={percent(kpis.avgFillRate)}
          hint="průměr přes akce s kapacitou"
        />
        <Stat
          icon="repeat-outline"
          label="Vracejí se"
          value={percent(kpis.repeatParticipationRate)}
          hint="účastníci s 2 a více přihláškami"
        />
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Komunitní zpráva</Text>
        <Text style={styles.cardSubtitle}>
          {report.periodLabel} · {formatShortRange(report.periodFrom, report.periodTo)}
        </Text>
        <View style={styles.reportRows}>
          <ReportRow label="Akce" value={String(report.current.eventsCount)} previous={report.previous.eventsCount} />
          <ReportRow
            label="Unikátní účastníci"
            value={String(report.current.participantsUnique)}
            previous={report.previous.participantsUnique}
          />
          <ReportRow
            label="Účastníci 50+"
            value={report.totalMembers50Plus ? percent(report.current.engagementRate50Plus) : '—'}
            previous={null}
          />
          <ReportRow
            label="Retence účastníků"
            value={percent(report.current.retentionRate)}
            previous={report.previous.retentionRate}
            asPercent
          />
        </View>
        {report.datavita.trend !== 'nedostatek dat' ? (
          <View style={styles.datavitaRow}>
            <Ionicons name="sparkles-outline" size={16} color={colors.purpleDark} />
            <Text style={styles.datavitaText}>
              Datavita {report.datavita.current != null ? `${Math.round(report.datavita.current)}/100` : '—'} ·{' '}
              {report.datavita.trend}
            </Text>
          </View>
        ) : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Nejúspěšnější akce</Text>
        {topEvents.length === 0 ? (
          <Text style={styles.empty}>Za tohle období zatím žádné akce.</Text>
        ) : (
          topEvents.map((event, index) => (
            <View key={event.id} style={styles.rankRow}>
              <Text style={styles.rank}>{index + 1}.</Text>
              <View style={styles.rankText}>
                <Text style={styles.rankTitle} numberOfLines={1}>
                  {event.title}
                </Text>
                <Text style={styles.rankMeta}>{formatLongDate(event.date_time)}</Text>
              </View>
              <View style={styles.rankValue}>
                <Text style={styles.rankNumber}>{event.approved}</Text>
                <Text style={styles.rankMeta}>účast</Text>
              </View>
            </View>
          ))
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Nejaktivnější organizátoři</Text>
        {organizers.length === 0 ? (
          <Text style={styles.empty}>Za tohle období nikdo nepořádal.</Text>
        ) : (
          organizers.map((organizer, index) => (
            <View key={organizer.id} style={styles.rankRow}>
              <Text style={styles.rank}>{index + 1}.</Text>
              <View style={styles.rankText}>
                <Text style={styles.rankTitle} numberOfLines={1}>
                  {organizer.name}
                </Text>
                <Text style={styles.rankMeta}>{organizer.events} akcí</Text>
              </View>
              <View style={styles.rankValue}>
                <Text style={styles.rankNumber}>{organizer.approved}</Text>
                <Text style={styles.rankMeta}>účast</Text>
              </View>
            </View>
          ))
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Kategorie</Text>
        {categories.length === 0 ? (
          <Text style={styles.empty}>Bez kategorií — akce zatím nejsou zařazené.</Text>
        ) : (
          categories.map((category) => (
            <View key={category.id} style={styles.categoryRow}>
              <View style={styles.categoryText}>
                <Text style={styles.categoryName}>{category.name}</Text>
                <Text style={styles.rankMeta}>
                  {category.events} akcí · {category.approved} účastníků
                </Text>
              </View>
              <View style={styles.fillTrack}>
                <View
                  style={[
                    styles.fillBar,
                    {
                      width: `${Math.min(100, Math.round(category.fillRate * 100))}%`,
                      backgroundColor: category.color || colors.purple,
                    },
                  ]}
                />
              </View>
            </View>
          ))
        )}
        <View style={styles.busiestRow}>
          <Ionicons name="time-outline" size={16} color={colors.inkMuted} />
          <Text style={styles.busiestText}>Nejvíc akcí vychází na {busiestDay.day}.</Text>
        </View>
      </View>
    </View>
  )
}

function Stat({
  icon,
  label,
  value,
  hint,
}: {
  icon: keyof typeof Ionicons.glyphMap
  label: string
  value: string
  hint: string
}) {
  return (
    <View style={styles.stat}>
      <View style={styles.statIcon}>
        <Ionicons name={icon} size={17} color={colors.purpleDark} />
      </View>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statHint}>{hint}</Text>
    </View>
  )
}

function ReportRow({
  label,
  value,
  previous,
  asPercent = false,
}: {
  label: string
  value: string
  previous: number | null
  asPercent?: boolean
}) {
  const delta =
    previous == null || value === '—'
      ? null
      : asPercent
        ? Math.round((Number.parseFloat(value) - previous * 100) * 10) / 10
        : Number.parseInt(value, 10) - previous
  return (
    <View style={styles.reportRow}>
      <Text style={styles.reportLabel}>{label}</Text>
      <View style={styles.reportValueWrap}>
        <Text style={styles.reportValue}>{value}</Text>
        {delta != null && delta !== 0 ? (
          <Chip
            label={`${delta > 0 ? '+' : ''}${delta}${asPercent ? ' b.' : ''}`}
            tone={delta > 0 ? 'success' : 'danger'}
          />
        ) : null}
      </View>
    </View>
  )
}

function formatShortRange(from: string, to: string): string {
  const format = (iso: string) =>
    new Date(iso).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' })
  return `${format(from)} – ${format(to)}`
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.lg },
  segments: {
    flexDirection: 'row',
    gap: 2,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: 3,
  },
  segment: {
    flex: 1,
    textAlign: 'center',
    paddingVertical: 8,
    borderRadius: radius.sm,
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: colors.inkMuted,
    overflow: 'hidden',
  },
  segmentActive: { backgroundColor: colors.surface, color: colors.ink },
  periodLabel: { fontSize: fontSize.xs, color: colors.inkMuted, marginTop: -spacing.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  stat: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 2,
  },
  statIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.purplePale,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  statValue: { fontSize: fontSize.xl, fontWeight: '800', color: colors.ink, letterSpacing: -0.5 },
  statLabel: { fontSize: fontSize.xs, fontWeight: '700', color: colors.inkMuted },
  statHint: { fontSize: 11, color: colors.inkFaint, lineHeight: 15 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  cardTitle: { fontSize: fontSize.md, fontWeight: '800', color: colors.ink, letterSpacing: -0.2 },
  cardSubtitle: { fontSize: fontSize.xs, color: colors.inkMuted },
  reportRows: { gap: spacing.sm, marginTop: spacing.xs },
  reportRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  reportLabel: { flex: 1, fontSize: fontSize.sm, color: colors.inkMuted },
  reportValueWrap: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  reportValue: { fontSize: fontSize.md, fontWeight: '800', color: colors.ink },
  datavitaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.purplePale,
    borderRadius: radius.sm,
    padding: spacing.sm,
    marginTop: spacing.xs,
  },
  datavitaText: { fontSize: fontSize.xs, fontWeight: '700', color: colors.purpleDark },
  empty: { fontSize: fontSize.sm, color: colors.inkMuted, paddingVertical: spacing.sm },
  rankRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 5 },
  rank: { width: 22, fontSize: fontSize.sm, fontWeight: '800', color: colors.inkFaint },
  rankText: { flex: 1, gap: 1 },
  rankTitle: { fontSize: fontSize.sm, fontWeight: '700', color: colors.ink },
  rankMeta: { fontSize: fontSize.xs, color: colors.inkMuted },
  rankValue: { alignItems: 'flex-end' },
  rankNumber: { fontSize: fontSize.md, fontWeight: '800', color: colors.purpleDark },
  categoryRow: { gap: 5, paddingVertical: 4 },
  categoryText: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  categoryName: { fontSize: fontSize.sm, fontWeight: '700', color: colors.ink },
  fillTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.surfaceMuted,
    overflow: 'hidden',
  },
  fillBar: { height: 6, borderRadius: 3 },
  busiestRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: spacing.xs },
  busiestText: { fontSize: fontSize.xs, color: colors.inkMuted },
})
