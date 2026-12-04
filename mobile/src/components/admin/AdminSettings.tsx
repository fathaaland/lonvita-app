import { Ionicons } from '@expo/vector-icons'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native'

import { Chip } from '@/components/Chip'
import { MunicipalityDataExportCard } from '@/components/admin/MunicipalityDataExportCard'
import {
  loadMunicipalityDetail,
  loadMunicipalityServices,
  setRulesForCreation,
  type MunicipalityDetail,
  type MunicipalityServices,
} from '@/lib/admin'
import { colors, fontSize, radius, spacing } from '@/theme'

const RULES_OPTIONS = [
  {
    value: 'municipality_only',
    label: 'Akce může zakládat pouze obec sama',
    hint: 'Nikdo jiný v obci akce zakládat nemůže.',
  },
  {
    value: 'approved_organizers',
    label: 'Obec schvaluje každou žádost o roli organizátora',
    hint: 'Kdokoli může požádat; obec rozhodne, koho pustí k zakládání akcí.',
  },
] as const

const BILLING_STATUS_LABELS: Record<MunicipalityServices['billingStatus'], string> = {
  active: 'Aktivní',
  suspended: 'Pozastaveno',
  read_only: 'Jen pro čtení',
  terminated: 'Ukončeno',
}

const PACKAGE_LABELS: Record<string, string> = { s: 'S', m: 'M', l: 'L' }

const WEEKDAY_NAMES = ['pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota', 'neděle']

const num = (value: number) => value.toLocaleString('cs-CZ')
const date = (iso: string) =>
  new Date(iso).toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' })
/** The period's last day — `periodEnd` is the first moment after it. */
const lastDay = (iso: string) => date(new Date(new Date(iso).getTime() - 1).toISOString())

/** Nastavení obce — the rules for founding events and, read only, the packages the obec has on
 * and how much of them it used. Prices and the contract are the platform's; the obec never sees
 * them here. */
export function AdminSettings({ municipalityId }: { municipalityId: string }) {
  const [detail, setDetail] = useState<MunicipalityDetail | null>(null)
  const [services, setServices] = useState<MunicipalityServices | null>(null)
  const [loading, setLoading] = useState(true)
  const [rules, setRules] = useState<string>('approved_organizers')
  const [saving, setSaving] = useState(false)
  const [servicesFailed, setServicesFailed] = useState(false)

  useEffect(() => {
    let current = true
    setLoading(true)
    setServicesFailed(false)
    Promise.all([
      loadMunicipalityDetail(municipalityId),
      loadMunicipalityServices(municipalityId).catch(() => null),
    ])
      .then(([municipality, loadedServices]) => {
        if (!current) return
        setDetail(municipality)
        setRules(municipality.rules_for_creation)
        setServices(loadedServices)
        setServicesFailed(!loadedServices)
      })
      .catch((cause) => {
        if (!current) return
        Alert.alert(
          'Nastavení se nepodařilo načíst',
          cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
        )
      })
      .finally(() => current && setLoading(false))
    return () => {
      current = false
    }
  }, [municipalityId])

  const changeRules = async (value: string) => {
    if (value === rules || saving) return
    const previous = rules
    setRules(value)
    setSaving(true)
    try {
      await setRulesForCreation(municipalityId, value)
    } catch (cause) {
      setRules(previous)
      Alert.alert(
        'Nastavení se nepodařilo uložit',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={colors.purple} />
        <Text style={styles.loadingText}>Načítám nastavení obce…</Text>
      </View>
    )
  }

  const s = services
  const licence = s?.licence
  const sms = s?.sms
  const scraping = s?.scraping

  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Ionicons name="options-outline" size={18} color={colors.purpleDark} />
          <Text style={styles.cardTitle}>Pravidla pro vytváření akcí</Text>
          {saving ? <ActivityIndicator size="small" color={colors.purple} /> : null}
        </View>
        {RULES_OPTIONS.map((option) => {
          const active = option.value === rules
          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityState={{ selected: active, disabled: saving }}
              disabled={saving}
              onPress={() => void changeRules(option.value)}
              style={[styles.ruleOption, active && styles.ruleOptionActive]}
            >
              <Ionicons
                name={active ? 'radio-button-on' : 'radio-button-off'}
                size={20}
                color={active ? colors.purple : colors.inkFaint}
              />
              <View style={styles.ruleText}>
                <Text style={styles.ruleLabel}>{option.label}</Text>
                <Text style={styles.ruleHint}>{option.hint}</Text>
              </View>
            </Pressable>
          )
        })}
      </View>

      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Ionicons name="wallet-outline" size={18} color={colors.purpleDark} />
          <Text style={styles.cardTitle}>Balíček služeb</Text>
          {s && s.billingStatus !== 'active' ? (
            <Chip label={BILLING_STATUS_LABELS[s.billingStatus]} tone="danger" />
          ) : null}
        </View>

        {servicesFailed ? (
          <Text style={styles.muted}>Služby se nepodařilo načíst.</Text>
        ) : !s ? (
          <Text style={styles.muted}>Načítám…</Text>
        ) : (
          <>
            {s.billingStatus === 'suspended' ? (
              <Banner
                text={
                  'SMS a import akcí z webu jsou pozastavené. Akce, přihlášky a e-maily fungují dál.' +
                  (s.billingNextStepAt
                    ? ` Pokud licenci neobnovíte do ${date(s.billingNextStepAt)}, obec přejde do režimu jen pro čtení.`
                    : '')
                }
              />
            ) : null}
            {s.billingStatus === 'read_only' ? (
              <Banner
                text={
                  'Obec má kvůli nezaplacené licenci přístup jen pro čtení — nic nového teď založit ani upravit nejde. Přihlášky na zveřejněné akce a jejich rušení fungují dál. Obnovu licence vyřídí provozovatel Lonvity.'
                }
              />
            ) : null}
            {s.billingStatus === 'terminated' ? (
              <Banner
                text={
                  'Smlouva obce s Lonvitou skončila — nic nového teď založit ani upravit nejde. Po uplynutí lhůty se údaje obce smažou. Přihlášky na zveřejněné akce a jejich rušení fungují dál.' +
                  (s.billingNextStepAt ? ` Údaje se smažou ${date(s.billingNextStepAt)}.` : '')
                }
              />
            ) : null}

            {licence ? (
              <ServiceRow
                icon="shield-checkmark-outline"
                title="Licence"
                badge={
                  licence.tier != null
                    ? `Pásmo ${licence.tier + 1}`
                    : 'Pásmo nestanoveno'
                }
              >
                {licence.tierRange ? (
                  <Text style={styles.serviceText}>
                    Pásmo pro obce {licence.tierRange} obyvatel
                    {licence.growthSteps > 0 ? ' (růstové pásmo)' : ''}
                    {licence.population != null
                      ? ` · obec má ${num(licence.population)} obyvatel`
                      : ''}
                  </Text>
                ) : null}
                <Text style={styles.serviceText}>
                  Aktivní uživatelé {num(licence.activeUsers)}
                  {licence.includedUsers != null
                    ? ` z ${num(licence.includedUsers)} v ceně`
                    : ''}{' '}
                  — přihlášení nebo na akci za posledních 90 dní.
                </Text>
                {licence.inTrial && licence.trialEndsAt ? (
                  <Text style={styles.warning}>
                    Zkušební provoz do {lastDay(licence.trialEndsAt)}.
                  </Text>
                ) : null}
                <Text style={styles.serviceText}>
                  Licenční období {date(licence.periodStart)} – {lastDay(licence.periodEnd)}
                </Text>
                {licence.paidUntil ? (
                  <Text style={licence.lapsed ? styles.danger : styles.serviceText}>
                    {licence.lapsed
                      ? `Licence byla zaplacená do ${lastDay(licence.paidUntil)} a vypršela — nová roční kvóta SMS se nenačte, dokud ji neprodloužíte.`
                      : `Zaplaceno do ${lastDay(licence.paidUntil)}.`}
                  </Text>
                ) : null}
              </ServiceRow>
            ) : null}

            <ServiceRow
              icon="mail-outline"
              title="E-mailová upozornění"
              badge="V licenci"
            >
              <Text style={styles.serviceText}>
                Přihlášky, změny a zrušení akcí e-mailem.
              </Text>
            </ServiceRow>

            {sms ? (
              <ServiceRow
                icon="chatbubble-ellipses-outline"
                title="SMS"
                badge={sms.enabled ? `Balíček ${PACKAGE_LABELS[sms.package] ?? sms.package}` : 'Neobjednáno'}
              >
                {sms.enabled ? (
                  <>
                    <Meter used={sms.usedParts} limit={sms.quota} />
                    <Text style={styles.serviceText}>
                      V licenčním roce odesláno {num(sms.usedParts)} z {num(sms.quota)} SMS
                      {sms.overageParts > 0
                        ? ` (z toho přečerpání ${num(sms.overageParts)})`
                        : ''}
                      .{' '}
                      {sms.usedParts < sms.quota
                        ? `Zbývá ${num(sms.quota - sms.usedParts)} SMS.`
                        : 'Kvóta je vyčerpaná — upozornění chodí jen e-mailem a v aplikaci.'}
                    </Text>
                  </>
                ) : (
                  <Text style={styles.serviceText}>
                    Zrušení akce i na telefon — lidem, kteří si SMS zapnou.
                  </Text>
                )}
              </ServiceRow>
            ) : null}

            {scraping ? (
              <ServiceRow
                icon="sparkles-outline"
                title="Import akcí z webu"
                badge={
                  scraping.enabled
                    ? `Balíček ${PACKAGE_LABELS[scraping.package] ?? scraping.package}`
                    : 'Neobjednáno'
                }
              >
                {scraping.enabled ? (
                  <>
                    <Meter used={scraping.enabledSources} limit={scraping.maxSources} />
                    <Text style={styles.serviceText}>
                      Zapnuté zdroje {scraping.enabledSources} z {scraping.maxSources} · kontrola{' '}
                      {scraping.frequency === 'twice_weekly' ? '2× týdně' : '1× týdně'},{' '}
                      {WEEKDAY_NAMES[scraping.slotDay - 1] ?? 'v týdnu'} v {scraping.slotHour}:00
                    </Text>
                    {scraping.freeThisYear ? (
                      <Text style={styles.faint}>Balíček S je první rok zdarma.</Text>
                    ) : null}
                  </>
                ) : (
                  <Text style={styles.serviceText}>
                    Akce z webu obce se samy načtou k převzetí.
                  </Text>
                )}
              </ServiceRow>
            ) : null}

            <Text style={styles.faint}>
              Neobjednanou službu nebo větší balíček vám zapne provozovatel Lonvity.
            </Text>
          </>
        )}
      </View>

      <MunicipalityDataExportCard municipalityId={municipalityId} />
    </View>
  )
}

function Banner({ text }: { text: string }) {
  return (
    <View style={styles.banner}>
      <Ionicons name="alert-circle-outline" size={16} color={colors.danger} />
      <Text style={styles.bannerText}>{text}</Text>
    </View>
  )
}

function Meter({ used, limit }: { used: number; limit: number }) {
  const share = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100
  return (
    <View style={styles.meterTrack}>
      <View style={[styles.meterFill, { width: `${share}%` }]} />
    </View>
  )
}

function ServiceRow({
  icon,
  title,
  badge,
  children,
}: {
  icon: keyof typeof Ionicons.glyphMap
  title: string
  badge?: string
  children?: React.ReactNode
}) {
  return (
    <View style={styles.serviceRow}>
      <Ionicons name={icon} size={18} color={colors.inkMuted} style={styles.serviceIcon} />
      <View style={styles.serviceBody}>
        <View style={styles.serviceHeader}>
          <Text style={styles.serviceTitle}>{title}</Text>
          {badge ? <Chip label={badge} tone="neutral" /> : null}
        </View>
        {children}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.md },
  loading: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.xl,
  },
  loadingText: { fontSize: fontSize.sm, color: colors.inkMuted },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.xs,
  },
  cardTitle: { flex: 1, fontSize: fontSize.md, fontWeight: '800', color: colors.ink },
  ruleOption: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
    padding: spacing.md,
  },
  ruleOptionActive: { borderColor: colors.purpleLight, backgroundColor: colors.purplePale },
  ruleText: { flex: 1, gap: 2 },
  ruleLabel: { fontSize: fontSize.sm, fontWeight: '700', color: colors.ink, lineHeight: 20 },
  ruleHint: { fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 17 },
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.dangerPale,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  bannerText: { flex: 1, fontSize: fontSize.sm, color: colors.danger, lineHeight: 20 },
  serviceRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceMuted,
    paddingTop: spacing.md,
  },
  serviceIcon: { marginTop: 1 },
  serviceBody: { flex: 1, gap: 5 },
  serviceHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  serviceTitle: { flex: 1, fontSize: fontSize.sm, fontWeight: '800', color: colors.ink },
  serviceText: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  warning: { fontSize: fontSize.sm, color: colors.warning, lineHeight: 20 },
  danger: { fontSize: fontSize.sm, color: colors.danger, lineHeight: 20 },
  faint: { fontSize: fontSize.xs, color: colors.inkFaint, lineHeight: 17 },
  muted: { fontSize: fontSize.sm, color: colors.inkMuted },
  meterTrack: {
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.surfaceMuted,
    overflow: 'hidden',
    marginVertical: 2,
  },
  meterFill: { height: 7, borderRadius: 4, backgroundColor: colors.purple },
})
