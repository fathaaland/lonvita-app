import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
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
import { SuperadminBilling } from '@/components/superadmin/SuperadminBilling'
import { SuperadminAudit, SuperadminCompliance, SuperadminOpsAlert } from '@/components/superadmin/SuperadminAudit'
import { SuperadminImport } from '@/components/superadmin/SuperadminImport'
import { SuperadminMicroregions } from '@/components/superadmin/SuperadminMicroregions'
import { SuperadminMunicipalities } from '@/components/superadmin/SuperadminMunicipalities'
import { SuperadminOrganizations } from '@/components/superadmin/SuperadminOrganizations'
import { SuperadminRequests } from '@/components/superadmin/SuperadminRequests'
import { SuperadminUsers } from '@/components/superadmin/SuperadminUsers'
import {
  loadSuperAdminMunicipalities,
  loadSuperAdminOrganizations,
  loadSuperAdminUsers,
  type SuperAdminMunicipality,
  type SuperAdminOrganization,
  type SuperAdminUser,
} from '@/lib/superadmin'
import { useAuth } from '@/providers/auth'
import { colors, fontSize, radius, spacing } from '@/theme'

type Tab =
  | 'municipalities'
  | 'users'
  | 'organizations'
  | 'microregions'
  | 'billing'
  | 'import'
  | 'requests'
  | 'compliance'
  | 'ops-alert'

const TABS: { value: Tab; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { value: 'municipalities', label: 'Obce', icon: 'business-outline' },
  { value: 'users', label: 'Uživatelé', icon: 'people-outline' },
  { value: 'organizations', label: 'Organizace', icon: 'storefront-outline' },
  { value: 'microregions', label: 'Mikroregiony', icon: 'git-network-outline' },
  { value: 'billing', label: 'Fakturace', icon: 'card-outline' },
  { value: 'import', label: 'Import akcí', icon: 'download-outline' },
  { value: 'requests', label: 'Žádosti', icon: 'clipboard-outline' },
  { value: 'compliance', label: 'Compliance', icon: 'shield-checkmark-outline' },
  { value: 'ops-alert', label: 'Ops alert test', icon: 'alert-circle-outline' },
]

/** The platform superadmin (Users.role === 'admin') — obce and people across the whole platform.
 * The rest of the web's superadmin (role requests, organizations, mikroregions, import, billing,
 * compliance) is added tab by tab. */
export default function SuperadminScreen() {
  const router = useRouter()
  const { status, isSuperAdmin } = useAuth()

  const [tab, setTab] = useState<Tab>('municipalities')
  const [municipalities, setMunicipalities] = useState<SuperAdminMunicipality[]>([])
  const [users, setUsers] = useState<SuperAdminUser[]>([])
  const [organizations, setOrganizations] = useState<SuperAdminOrganization[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pendingRequests, setPendingRequests] = useState(0)

  const load = useCallback(async () => {
    try {
      const [loadedMunicipalities, loadedUsers, loadedOrganizations] = await Promise.all([
        loadSuperAdminMunicipalities(),
        loadSuperAdminUsers(),
        loadSuperAdminOrganizations(),
      ])
      setMunicipalities(loadedMunicipalities)
      setUsers(loadedUsers)
      setOrganizations(loadedOrganizations)
      setError(null)
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Superadmin se nepodařilo načíst.',
      )
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    if (status !== 'signedIn' || !isSuperAdmin) return
    void load()
  }, [load, status, isSuperAdmin])

  const refresh = () => {
    setRefreshing(true)
    void load()
  }

  if (status === 'loading') {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppHeader title="Superadmin" onBack={() => router.back()} />
        <View style={styles.center}>
          <ActivityIndicator color={colors.purple} />
        </View>
      </SafeAreaView>
    )
  }

  if (status !== 'signedIn') {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppHeader title="Superadmin" onBack={() => router.back()} />
        <SignInPrompt
          icon="shield-outline"
          title="Přihlaste se"
          message="Superadmin vidí obce a účty celé platformy až po přihlášení."
        />
      </SafeAreaView>
    )
  }

  if (!isSuperAdmin) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppHeader title="Superadmin" onBack={() => router.back()} />
        <EmptyState
          title="Přístup jen pro superadmina"
          message="Tuhle část vidí jen provozovatel Lonvity."
        />
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <AppHeader title="Superadmin" onBack={() => router.back()} />
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabs}
        >
          {TABS.map((item) => {
            const active = item.value === tab
            const badge = item.value === 'requests' ? pendingRequests : 0
            return (
              <Text
                key={item.value}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setTab(item.value)}
                style={[styles.tab, active && styles.tabActive]}
              >
                {item.label}
                {badge > 0 ? ` (${badge})` : ''}
              </Text>
            )
          })}
        </ScrollView>

        {error ? (
          <EmptyState
            title="Nepodařilo se načíst data"
            message={error}
            action={
              <Text style={styles.retry} onPress={() => void load()}>
                Zkusit znovu
              </Text>
            }
          />
        ) : loading ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.purple} />
            <Text style={styles.loadingText}>Načítám platformu…</Text>
          </View>
        ) : tab === 'municipalities' ? (
          <SuperadminMunicipalities municipalities={municipalities} onChanged={() => void load()} />
        ) : tab === 'organizations' ? (
          <SuperadminOrganizations
            organizations={organizations}
            municipalities={municipalities}
            users={users}
            onChanged={() => void load()}
          />
        ) : tab === 'microregions' ? (
          <SuperadminMicroregions municipalities={municipalities} />
        ) : tab === 'import' ? (
          <SuperadminImport />
        ) : tab === 'billing' ? (
          <SuperadminBilling />
        ) : tab === 'requests' ? (
          <SuperadminRequests
            municipalities={municipalities}
            onPendingCountChange={setPendingRequests}
          />
        ) : tab === 'compliance' ? (
          <SuperadminCompliance />
        ) : tab === 'ops-alert' ? (
          <SuperadminOpsAlert />
        ) : (
          <SuperadminUsers
            users={users}
            municipalities={municipalities}
            onChanged={() => void load()}
          />
        )}
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxxl,
    gap: spacing.lg,
  },
  tabs: { flexDirection: 'row', gap: spacing.xs, paddingVertical: 2 },
  tab: {
    paddingHorizontal: spacing.lg,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: 'transparent',
    fontSize: fontSize.sm,
    fontWeight: '700',
    color: colors.inkMuted,
    overflow: 'hidden',
  },
  tabActive: {
    backgroundColor: colors.surface,
    borderColor: colors.borderStrong,
    color: colors.ink,
  },
  center: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl },
  loadingText: { fontSize: fontSize.sm, color: colors.inkMuted },
  retry: { fontSize: fontSize.sm, fontWeight: '700', color: colors.purpleDark, textAlign: 'center' },
})
