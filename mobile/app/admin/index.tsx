import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { AppHeader } from '@/components/AppHeader'
import { EmptyState } from '@/components/EmptyState'
import { SignInPrompt } from '@/components/SignInPrompt'
import { AdminEvents } from '@/components/admin/AdminEvents'
import { AdminImport } from '@/components/admin/AdminImport'
import { AdminOrganizers } from '@/components/admin/AdminOrganizers'
import { AdminOverview } from '@/components/admin/AdminOverview'
import { AdminRequests } from '@/components/admin/AdminRequests'
import { AdminSettings } from '@/components/admin/AdminSettings'
import { AdminVolunteers } from '@/components/admin/AdminVolunteers'
import { BillingStatusNotice } from '@/components/admin/BillingStatusNotice'
import { RegionNotice } from '@/components/admin/RegionNotice'
import {
  loadCoOrganizingRequests,
  loadEscalatedDeletionRequests,
  loadMunicipalityDashboard,
  loadMunicipalityOptions,
  loadOrganizerRequests,
  loadReviewComplaints,
  type AdminPeriod,
  type DashboardScope,
  type MunicipalityDashboard,
  type MunicipalityOption,
} from '@/lib/admin'
import { useAuth } from '@/providers/auth'
import { colors, fontSize, radius, spacing } from '@/theme'

type Tab = 'overview' | 'events' | 'volunteers' | 'organizers' | 'requests' | 'import' | 'settings'

const TABS: { value: Tab; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { value: 'overview', label: 'Přehled', icon: 'bar-chart-outline' },
  { value: 'events', label: 'Akce', icon: 'calendar-outline' },
  { value: 'volunteers', label: 'Dobrovolníci', icon: 'hand-left-outline' },
  { value: 'organizers', label: 'Organizátoři', icon: 'people-outline' },
  { value: 'requests', label: 'Žádosti', icon: 'clipboard-outline' },
  { value: 'import', label: 'Import akcí', icon: 'download-outline' },
  { value: 'settings', label: 'Nastavení', icon: 'settings-outline' },
]

export default function AdminScreen() {
  const router = useRouter()
  const { user, profile, roles, isSuperAdmin, administeredMunicipalityIds, status } = useAuth()

  const [tab, setTab] = useState<Tab>('overview')
  const [scope, setScope] = useState<DashboardScope>('all')
  const [period, setPeriod] = useState<AdminPeriod>('30')
  const [options, setOptions] = useState<MunicipalityOption[]>([])
  const [selectedMunicipalityId, setSelectedMunicipalityId] = useState<string | null>(null)
  const [dashboard, setDashboard] = useState<MunicipalityDashboard | null>(null)
  const [pendingRequests, setPendingRequests] = useState(0)
  const [pendingImports, setPendingImports] = useState(0)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const latestLoad = useRef(0)

  const resolvesToAdmin = isSuperAdmin || administeredMunicipalityIds.length > 0

  const targetMunicipalityId =
    selectedMunicipalityId ??
    administeredMunicipalityIds[0] ??
    profile?.municipality_id ??
    null

  const municipalityName =
    dashboard?.municipalityName ??
    options.find((option) => option.id === targetMunicipalityId)?.name ??
    'obec'

  const load = useCallback(
    async (withSpinner = false) => {
      if (!targetMunicipalityId || !(isSuperAdmin || administeredMunicipalityIds.length > 0)) {
        setLoading(false)
        return
      }
      const request = ++latestLoad.current
      if (withSpinner) setLoading(true)
      try {
        const [data, roles, coOrganizing, leaving, complaints] = await Promise.all([
          loadMunicipalityDashboard(targetMunicipalityId, scope),
          loadOrganizerRequests(targetMunicipalityId).catch(() => []),
          loadCoOrganizingRequests(targetMunicipalityId).catch(() => []),
          loadEscalatedDeletionRequests(targetMunicipalityId).catch(() => []),
          loadReviewComplaints(targetMunicipalityId).catch(() => []),
        ])
        if (request !== latestLoad.current) return
        setDashboard(data)
        setPendingRequests(roles.length + coOrganizing.length + leaving.length + complaints.length)
        setError(null)
      } catch (cause) {
        if (request !== latestLoad.current) return
        setError(
          cause instanceof Error ? cause.message : 'Přehled obce se nepodařilo načíst.',
        )
      } finally {
        if (request === latestLoad.current) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [scope, targetMunicipalityId, isSuperAdmin, administeredMunicipalityIds.length],
  )

  useEffect(() => {
    if (status !== 'signedIn') return
    if (administeredMunicipalityIds.length < 2) {
      setOptions([])
      return
    }
    loadMunicipalityOptions(administeredMunicipalityIds)
      .then(setOptions)
      .catch(() => setOptions([]))
  }, [administeredMunicipalityIds.join(','), status])

  useEffect(() => {
    if (status !== 'signedIn' || !resolvesToAdmin) return
    void load(true)
  }, [load, status, resolvesToAdmin])

  const refresh = () => {
    setRefreshing(true)
    void load(false)
  }

  if (status === 'loading') {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <Loading />
      </SafeAreaView>
    )
  }

  if (!user) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppHeader title="Správa obce" onBack={() => router.back()} />
        <SignInPrompt
          icon="business-outline"
          title="Správa obce po přihlášení"
          message="Přihlaste se účtem správce obce. Procházet akce můžete i bez účtu."
        />
      </SafeAreaView>
    )
  }

  if (!resolvesToAdmin) {
    // The account's profile and roles arrive together with the administered obce; until they do,
    // don't tell a freshly signed-in admin they have no obec.
    if (!profile && roles.length === 0) {
      return (
        <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
          <AppHeader title="Správa obce" onBack={() => router.back()} />
          <Loading />
        </SafeAreaView>
      )
    }
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppHeader title="Správa obce" onBack={() => router.back()} />
        <EmptyState
          title="Tahle stránka je pro správce obce"
          message="Váš účet nemá roli správce žádné obce. Pokud ji potřebujete, ozvěte se svému koordinátorovi."
        />
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <AppHeader title="Správa obce" onBack={() => router.back()} />
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        {options.length > 1 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.municipalityRow}
          >
            {options.map((option) => {
              const active = option.id === targetMunicipalityId
              return (
                <Text
                  key={option.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    setSelectedMunicipalityId(option.id)
                    setDashboard(null)
                    setPendingImports(0)
                  }}
                  style={[styles.municipalityChip, active && styles.municipalityChipActive]}
                >
                  {option.name}
                </Text>
              )
            })}
          </ScrollView>
        ) : null}

        {targetMunicipalityId ? (
          <>
            <BillingStatusNotice municipalityId={targetMunicipalityId} />
            <RegionNotice
              municipalityId={targetMunicipalityId}
              municipalityName={municipalityName}
            />
          </>
        ) : null}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabs}
        >
          {TABS.map((item) => {
            const active = item.value === tab
            const badge =
              item.value === 'requests'
                ? pendingRequests
                : item.value === 'import'
                  ? pendingImports
                  : 0
            return (
              <Text
                key={item.value}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setTab(item.value)}
                style={[styles.tab, active && styles.tabActive]}
              >
                {item.label}
                {badge > 0 ? <Text style={styles.tabBadge}> {badge}</Text> : null}
              </Text>
            )
          })}
        </ScrollView>

        {tab === 'overview' || tab === 'events' ? (
          <View style={styles.scopeRow}>
            {(
              [
                { value: 'all' as const, label: 'Celá obec' },
                { value: 'mine' as const, label: 'Jen moje akce' },
              ] as const
            ).map((option) => {
              const active = scope === option.value
              return (
                <Text
                  key={option.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    setScope(option.value)
                    setDashboard(null)
                  }}
                  style={[styles.scope, active && styles.scopeActive]}
                >
                  {option.label}
                </Text>
              )
            })}
          </View>
        ) : null}

        {tab === 'requests' ? (
          <AdminRequests
            municipalityId={targetMunicipalityId ?? ''}
            onPendingCountChange={setPendingRequests}
          />
        ) : tab === 'volunteers' ? (
          targetMunicipalityId ? (
            <AdminVolunteers
              municipalityId={targetMunicipalityId}
              municipalityName={municipalityName}
            />
          ) : null
        ) : tab === 'organizers' ? (
          <AdminOrganizers municipalityId={targetMunicipalityId ?? ''} />
        ) : tab === 'import' ? (
          // Import stands alone from the dashboard too — its sources and candidates load by obec.
          targetMunicipalityId ? (
            <AdminImport
              municipalityId={targetMunicipalityId}
              onPendingCountChange={setPendingImports}
            />
          ) : null
        ) : tab === 'settings' ? (
          // The obec's rules and packages don't depend on the dashboard, so they stay reachable
          // even when its numbers failed to load.
          targetMunicipalityId ? (
            <AdminSettings municipalityId={targetMunicipalityId} />
          ) : null
        ) : loading && !dashboard ? (
          <Loading />
        ) : error ? (
          <EmptyState
            title="Přehled se nepodařilo načíst"
            message={error}
            action={
              <Text style={styles.retry} onPress={() => void load(true)}>
                Zkusit znovu
              </Text>
            }
          />
        ) : dashboard ? (
          tab === 'overview' ? (
            <AdminOverview
              dashboard={dashboard}
              period={period}
              onPeriodChange={setPeriod}
            />
          ) : (
            <AdminEvents dashboard={dashboard} onChanged={() => void load(false)} />
          )
        ) : null}
      </ScrollView>
    </SafeAreaView>
  )
}

function Loading() {
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={colors.purple} />
      <Text style={styles.loadingText}>Načítám správu obce…</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxxl,
    gap: spacing.lg,
  },
  municipalityRow: { gap: spacing.sm, paddingVertical: 2 },
  municipalityChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: colors.inkMuted,
    overflow: 'hidden',
  },
  municipalityChipActive: {
    backgroundColor: colors.purple,
    borderColor: colors.purple,
    color: '#FFFFFF',
  },
  tabs: { flexDirection: 'row', gap: spacing.xs, paddingVertical: 2 },
  tab: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: 'transparent',
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: colors.inkMuted,
    overflow: 'hidden',
  },
  tabActive: {
    backgroundColor: colors.surface,
    borderColor: colors.borderStrong,
    color: colors.ink,
  },
  tabBadge: { color: colors.purpleDark, fontWeight: '800' },
  scopeRow: {
    flexDirection: 'row',
    gap: 2,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: 3,
  },
  scope: {
    flex: 1,
    textAlign: 'center',
    paddingVertical: 7,
    borderRadius: radius.sm,
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: colors.inkMuted,
    overflow: 'hidden',
  },
  scopeActive: { backgroundColor: colors.surface, color: colors.ink },
  loading: { alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
  loadingText: { fontSize: fontSize.sm, color: colors.inkMuted },
  retry: {
    fontSize: fontSize.sm,
    fontWeight: '700',
    color: colors.purpleDark,
    textAlign: 'center',
  },
})
