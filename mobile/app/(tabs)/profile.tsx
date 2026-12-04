import { Ionicons } from '@expo/vector-icons'
import * as Device from 'expo-device'
import { Image } from 'expo-image'
import * as ImagePicker from 'expo-image-picker'
import * as Linking from 'expo-linking'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useState } from 'react'
import {
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Button } from '@/components/Button'
import { Chip } from '@/components/Chip'
import { SignInPrompt } from '@/components/SignInPrompt'
import { api, mediaUrl, uploadFile, where } from '@/lib/api'
import { mapMyRegistration, type RawRegistrationWithEvent } from '@/lib/map'
import {
  hasNotificationPermission,
  registerForPushNotifications,
  requestNotificationPermission,
} from '@/lib/push'
import { useAuth } from '@/providers/auth'
import { colors, fontSize, radius, spacing } from '@/theme'
import type { PasskeyRow } from '@/types'

const HOUR_MS = 60 * 60 * 1000

const ROLE_LABELS: Record<string, string> = {
  admin: 'Administrátor',
  municipality_admin: 'Správce obce',
  organizer: 'Pořadatel',
  prescriber: 'Předepisující',
}

export default function ProfileScreen() {
  const router = useRouter()
  const {
    user,
    profile,
    roles,
    isSuperAdmin,
    administeredMunicipalityIds,
    signOut,
    refreshAccount,
    listPasskeys,
    addPasskey,
    removePasskey,
    passkeysAvailable,
  } = useAuth()

  const [stats, setStats] = useState({ upcoming: 0, attended: 0, volunteerHours: 0 })
  const [passkeys, setPasskeys] = useState<PasskeyRow[]>([])
  const [loadingPasskeys, setLoadingPasskeys] = useState(true)
  const [passkeyBusy, setPasskeyBusy] = useState(false)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [pushEnabled, setPushEnabled] = useState(false)
  const [pushBusy, setPushBusy] = useState(false)
  const [municipalityName, setMunicipalityName] = useState<string | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteText, setDeleteText] = useState('')
  const [deleteBusy, setDeleteBusy] = useState(false)

  const loadPasskeys = useCallback(async () => {
    if (!passkeysAvailable) {
      setLoadingPasskeys(false)
      return
    }
    try {
      setPasskeys(await listPasskeys())
    } catch {
      // A profile screen without the list still works.
    } finally {
      setLoadingPasskeys(false)
    }
  }, [listPasskeys, passkeysAvailable])

  const loadStats = useCallback(async () => {
    if (!user) {
      setStats({ upcoming: 0, attended: 0, volunteerHours: 0 })
      return
    }
    try {
      const result = await api.get<{ docs: RawRegistrationWithEvent[] }>(
        `/registrations?${where({ user: user.id })}&depth=2&limit=200`,
      )
      const approved = result.docs
        .map(mapMyRegistration)
        .filter((row) => row.status === 'approved' && row.events)
      const now = Date.now()
      const endOf = (event: NonNullable<(typeof approved)[number]['events']>) =>
        new Date(event.end_date_time ?? event.date_time).getTime()
      const upcoming = approved.filter((row) => endOf(row.events!) >= now)
      const went = approved.filter((row) => endOf(row.events!) < now)
      // Volunteer hours from the events' own length; one without an end counts as an hour.
      const volunteerMs = went
        .filter((row) => row.role === 'volunteer')
        .reduce(
          (sum, row) =>
            sum +
            Math.max(
              HOUR_MS,
              endOf(row.events!) - new Date(row.events!.date_time).getTime(),
            ),
          0,
        )
      setStats({
        upcoming: upcoming.length,
        attended: went.length,
        volunteerHours: Math.round(volunteerMs / HOUR_MS),
      })
    } catch {
      // The numbers are a nicety; the profile works without them.
    }
  }, [user])

  useFocusEffect(
    useCallback(() => {
      void loadPasskeys()
      void loadStats()
      void hasNotificationPermission().then(setPushEnabled)
      if (profile?.municipality_id) {
        api
          .get<{ name: string }>(`/municipalities/${profile.municipality_id}?depth=0`, { auth: false })
          .then((row) => setMunicipalityName(row.name))
          .catch(() => undefined)
      }
    }, [loadPasskeys, loadStats, profile?.municipality_id]),
  )

  const addOnePasskey = async () => {
    setPasskeyBusy(true)
    try {
      const label = Device.modelName ?? (Platform.OS === 'ios' ? 'iPhone' : 'Android zařízení')
      const created = await addPasskey(label)
      if (!created) return
      await loadPasskeys()
      Alert.alert('Hotovo', 'Přihlášení obličejem je pro tento účet připravené.')
    } catch (cause) {
      Alert.alert(
        'Passkey se nepodařilo přidat',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setPasskeyBusy(false)
    }
  }

  const confirmRemovePasskey = (passkey: PasskeyRow) => {
    Alert.alert(
      'Odebrat passkey?',
      `„${passkey.deviceLabel}“ se už nebude moct přihlásit obličejem. Ostatní zařízení zůstanou.`,
      [
        { text: 'Zrušit', style: 'cancel' },
        {
          text: 'Odebrat',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                await removePasskey(passkey.id)
                setPasskeys((current) => current.filter((row) => row.id !== passkey.id))
              } catch (cause) {
                Alert.alert(
                  'Nepodařilo se odebrat',
                  cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
                )
              }
            })()
          },
        },
      ],
    )
  }

  const changeAvatar = () => {
    Alert.alert('Profilová fotografie', undefined, [
      { text: 'Vyfotit', onPress: () => void pickAvatar(true) },
      { text: 'Vybrat z galerie', onPress: () => void pickAvatar(false) },
      { text: 'Zrušit', style: 'cancel' },
    ])
  }

  const pickAvatar = async (fromCamera: boolean) => {
    if (!profile) return
    try {
      const permission = fromCamera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync()
      if (!permission.granted) {
        Alert.alert('Přístup není povolený', 'Povolte ho prosím v nastavení telefonu.')
        return
      }

      const result = fromCamera
        ? await ImagePicker.launchCameraAsync({
            mediaTypes: ['images'],
            allowsEditing: true,
            aspect: [1, 1],
            quality: 0.8,
          })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            allowsEditing: true,
            aspect: [1, 1],
            quality: 0.8,
          })
      if (result.canceled || !result.assets[0]) return

      setAvatarBusy(true)
      const asset = result.assets[0]
      const uploaded = await uploadFile<{ id: number }>(
        'media',
        {
          uri: asset.uri,
          name: asset.fileName ?? `avatar-${Date.now()}.jpg`,
          type: asset.mimeType ?? 'image/jpeg',
        },
        { alt: profile.full_name },
      )
      await api.patch(`/profiles/${profile.id}`, { avatar: uploaded.id })
      await refreshAccount()
    } catch (cause) {
      Alert.alert(
        'Fotografii se nepodařilo uložit',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setAvatarBusy(false)
    }
  }

  const enablePush = async () => {
    setPushBusy(true)
    try {
      const allowed = await requestNotificationPermission()
      if (!allowed) {
        Alert.alert(
          'Oznámení jsou vypnutá',
          'Povolte je prosím v nastavení telefonu, ať vám neuteče žádná změna u vašich akcí.',
          [
            { text: 'Zavřít', style: 'cancel' },
            { text: 'Otevřít nastavení', onPress: () => void Linking.openSettings() },
          ],
        )
        return
      }
      const token = await registerForPushNotifications()
      setPushEnabled(Boolean(token))
      if (!token) {
        Alert.alert(
          'Oznámení se nepodařilo zapnout',
          'Push notifikace fungují v nainstalované aplikaci. Ve vývojovém Expo Go je zapnout nelze.',
        )
      }
    } finally {
      setPushBusy(false)
    }
  }

  const confirmSignOut = () => {
    Alert.alert('Odhlásit se?', 'Na tomto zařízení budete muset zadat přihlašovací údaje znovu.', [
      { text: 'Zrušit', style: 'cancel' },
      { text: 'Odhlásit', style: 'destructive', onPress: () => void signOut() },
    ])
  }

  /** App Store 5.1.1(v): an account created in the app must also be deletable in the app. */
  const startDelete = async () => {
    try {
      const result = await api.get<{
        blockingEvents?: { title: string; date_time: string }[]
        soleAdminOf?: { name: string }[]
      }>('/account/delete')
      const blockers = [
        ...(result.blockingEvents ?? []).map(
          (event) =>
            `• akce „${event.title}“ (${new Date(event.date_time).toLocaleDateString('cs-CZ')}) — nejdřív ji zrušte nebo předejte`,
        ),
        ...(result.soleAdminOf ?? []).map(
          (obec) => `• obec ${obec.name} — nejdřív jmenujte jiného správce`,
        ),
      ]
      if (blockers.length > 0) {
        Alert.alert('Účet zatím nelze smazat', blockers.join('\n'))
        return
      }
      setDeleteText('')
      setDeleteOpen(true)
    } catch (cause) {
      Alert.alert(
        'Nepodařilo se ověřit účet',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    }
  }

  const deleteAccount = async () => {
    if (deleteText.trim().toUpperCase() !== 'SMAZAT') return
    setDeleteBusy(true)
    try {
      await api.post('/account/delete', { confirm: 'SMAZAT' })
      setDeleteOpen(false)
      await signOut()
      Alert.alert('Účet byl smazán', 'Vaše účast na akcích zůstane v anonymizované podobě.')
    } catch (cause) {
      Alert.alert(
        'Účet se nepodařilo smazat',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setDeleteBusy(false)
    }
  }

  if (!user) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <View style={styles.signedOut}>
          <Text style={styles.title}>Profil</Text>
          <SignInPrompt
            icon="person-outline"
            title="Váš profil po přihlášení"
            message="Spravujte osobní údaje, notifikace i přihlášení obličejem. Procházet akce můžete i bez účtu."
          />
        </View>
      </SafeAreaView>
    )
  }

  const avatar = mediaUrl(profile?.avatar_url)
  const initials = profile?.full_name
    ?.split(' ')
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text style={styles.title}>Profil</Text>

        <View style={styles.identity}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Změnit profilovou fotografii"
            onPress={changeAvatar}
            style={styles.avatarWrap}
          >
            {avatar ? (
              <Image source={{ uri: avatar }} style={styles.avatar} contentFit="cover" />
            ) : (
              <View style={[styles.avatar, styles.avatarFallback]}>
                <Text style={styles.avatarInitials}>{initials || '?'}</Text>
              </View>
            )}
            <View style={styles.avatarBadge}>
              <Ionicons name="camera" size={13} color="#FFFFFF" />
            </View>
            {avatarBusy ? <View style={styles.avatarBusy} /> : null}
          </Pressable>

          <View style={styles.identityText}>
            <Text style={styles.name}>{profile?.full_name ?? 'Bez jména'}</Text>
            <Text style={styles.email}>{user?.email}</Text>
            <View style={styles.roleRow}>
              {roles.length === 0 ? <Chip label="Člen" tone="neutral" /> : null}
              {roles.map((role) => (
                <Chip key={role} label={ROLE_LABELS[role] ?? role} tone="purple" />
              ))}
            </View>
          </View>
        </View>

        <View style={styles.statsRow}>
          <Stat value={stats.upcoming} label="Nadcházející" />
          <Stat value={stats.attended} label="Navštíveno" />
          <Stat value={stats.volunteerHours} label="Dobr. hodin" />
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Moje obec</Text>
          <Text style={styles.cardValue}>
            {municipalityName ??
              (profile?.municipality_id ? 'Načítám…' : 'Bez obce — vidíte akce ze všech obcí')}
          </Text>
        </View>

        {isSuperAdmin || administeredMunicipalityIds.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/admin')}
            style={styles.adminCard}
          >
            <View style={styles.adminIcon}>
              <Ionicons name="business-outline" size={22} color={colors.purpleDark} />
            </View>
            <View style={styles.adminText}>
              <Text style={styles.adminTitle}>Správa obce</Text>
              <Text style={styles.adminHint}>
                Přehled, žádosti, akce a organizátoři obce
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
          </Pressable>
        ) : null}

        {isSuperAdmin ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/superadmin')}
            style={[styles.adminCard, styles.superadminCard]}
          >
            <View style={styles.adminIcon}>
              <Ionicons name="shield-checkmark-outline" size={22} color={colors.purpleDark} />
            </View>
            <View style={styles.adminText}>
              <Text style={styles.adminTitle}>Superadmin</Text>
              <Text style={styles.adminHint}>
                Obce, uživatelé a role celé platformy
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
          </Pressable>
        ) : null}

        <Button
          label="Upravit profil a notifikace"
          icon="create-outline"
          variant="secondary"
          onPress={() => router.push('/profile/edit')}
        />

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionHeading}>
              <Text style={styles.sectionTitle}>Přihlášení obličejem</Text>
              <Text style={styles.sectionHint}>
                Face ID, Touch ID nebo Android biometrika. Otisk i obličej zůstávají v telefonu.
              </Text>
            </View>
          </View>

          {!passkeysAvailable ? (
            <View style={styles.noteBox}>
              <Ionicons name="information-circle-outline" size={18} color={colors.inkMuted} />
              <Text style={styles.noteText}>
                Passkey vyžadují nainstalovanou aplikaci (ne Expo Go) a připravenou doménu.
              </Text>
            </View>
          ) : loadingPasskeys ? (
            <Text style={styles.muted}>Načítám zařízení…</Text>
          ) : passkeys.length === 0 ? (
            <Text style={styles.muted}>Zatím nemáte žádné zařízení. Přidejte si to, které používáte.</Text>
          ) : (
            passkeys.map((passkey) => (
              <View key={passkey.id} style={styles.passkeyRow}>
                <View style={styles.passkeyIcon}>
                  <Ionicons name="finger-print" size={20} color={colors.purpleDark} />
                </View>
                <View style={styles.passkeyText}>
                  <Text style={styles.passkeyLabel}>{passkey.deviceLabel}</Text>
                  <Text style={styles.passkeyMeta}>
                    {passkey.lastUsedAt
                      ? `Naposledy použito ${new Date(passkey.lastUsedAt).toLocaleDateString('cs-CZ')}`
                      : 'Zatím nepoužito'}
                    {passkey.backedUp ? ' · zálohováno' : ''}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Odebrat ${passkey.deviceLabel}`}
                  hitSlop={8}
                  onPress={() => confirmRemovePasskey(passkey)}
                >
                  <Ionicons name="trash-outline" size={20} color={colors.danger} />
                </Pressable>
              </View>
            ))
          )}

          {passkeysAvailable ? (
            <Button
              label="Přidat toto zařízení"
              icon="scan-outline"
              variant="secondary"
              onPress={() => void addOnePasskey()}
              loading={passkeyBusy}
              disabled={passkeyBusy}
            />
          ) : null}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Oznámení</Text>
          <Text style={styles.sectionHint}>
            Upozorníme vás na schválení přihlášky, změnu akce i nové zprávy.
          </Text>
          {pushEnabled ? (
            <View style={styles.rowBetween}>
              <Chip label="Zapnuto" tone="success" />
              <Pressable onPress={() => void Linking.openSettings()} hitSlop={8}>
                <Text style={styles.link}>Nastavení</Text>
              </Pressable>
            </View>
          ) : (
            <Button
              label="Povolit oznámení"
              icon="notifications-outline"
              variant="secondary"
              onPress={() => void enablePush()}
              loading={pushBusy}
              disabled={pushBusy}
            />
          )}
        </View>

        <View style={styles.section}>
          <Pressable
            accessibilityRole="button"
            onPress={() => void Linking.openURL('https://app.lonvita.cz/ochrana-osobnich-udaju')}
            style={styles.linkRow}
          >
            <Ionicons name="shield-checkmark-outline" size={20} color={colors.ink} />
            <Text style={styles.linkRowText}>Ochrana osobních údajů</Text>
            <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => void Linking.openURL('https://app.lonvita.cz/podminky')}
            style={styles.linkRow}
          >
            <Ionicons name="document-text-outline" size={20} color={colors.ink} />
            <Text style={styles.linkRowText}>Podmínky používání</Text>
            <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
          </Pressable>
        </View>

        <Button label="Odhlásit se" variant="danger" onPress={confirmSignOut} />

        <Pressable accessibilityRole="button" onPress={() => void startDelete()} hitSlop={8}>
          <Text style={styles.deleteLink}>Smazat účet</Text>
        </Pressable>

        <Text style={styles.version}>Lonvita · verze 1.0.0</Text>
      </ScrollView>

      <Modal
        visible={deleteOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setDeleteOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Smazat účet</Text>
            <Text style={styles.modalText}>
              Účet anonymizujeme. Vaše přihlášky na akce zůstanou ve statistikách obce, ale bez
              jména a e-mailu. Tuto akci nelze vzít zpět.
            </Text>
            <Text style={styles.modalLabel}>Pro potvrzení napište SMAZAT</Text>
            <TextInput
              value={deleteText}
              onChangeText={setDeleteText}
              autoCapitalize="characters"
              placeholder="SMAZAT"
              placeholderTextColor={colors.inkFaint}
              style={styles.modalInput}
            />
            <View style={styles.modalActions}>
              <Button
                label="Zrušit"
                variant="ghost"
                onPress={() => setDeleteOpen(false)}
                disabled={deleteBusy}
                style={styles.modalButton}
              />
              <Button
                label="Smazat účet"
                variant="danger"
                onPress={() => void deleteAccount()}
                loading={deleteBusy}
                disabled={deleteBusy || deleteText.trim().toUpperCase() !== 'SMAZAT'}
                style={styles.modalButton}
              />
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  )
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  signedOut: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    gap: spacing.xl,
  },
  statsRow: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.md,
  },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: {
    fontSize: fontSize.xl,
    fontWeight: '800',
    color: colors.purpleDark,
    letterSpacing: -0.5,
  },
  statLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.inkMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxxl,
    gap: spacing.xl,
  },
  title: {
    fontSize: fontSize.xxl,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: -0.8,
  },
  identity: { flexDirection: 'row', gap: spacing.lg, alignItems: 'center' },
  avatarWrap: { width: 84, height: 84 },
  avatar: { width: 84, height: 84, borderRadius: 42, backgroundColor: colors.sandPale },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  avatarInitials: { fontSize: 28, fontWeight: '800', color: colors.purpleDark },
  avatarBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.purple,
    borderWidth: 3,
    borderColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarBusy: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 42,
    backgroundColor: 'rgba(255,255,255,0.6)',
  },
  identityText: { flex: 1, gap: 3 },
  name: { fontSize: fontSize.xl, fontWeight: '800', color: colors.ink },
  email: { fontSize: fontSize.sm, color: colors.inkMuted },
  roleRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: 4,
  },
  adminCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.purplePale,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.purpleLight,
    padding: spacing.lg,
  },
  adminIcon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  superadminCard: { backgroundColor: colors.sandPale, borderColor: colors.sand },
  adminText: { flex: 1, gap: 2 },
  adminTitle: { fontSize: fontSize.md, fontWeight: '800', color: colors.purpleDark },
  adminHint: { fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 17 },
  cardTitle: { fontSize: fontSize.xs, fontWeight: '700', color: colors.inkMuted, textTransform: 'uppercase', letterSpacing: 0.6 },
  cardValue: { fontSize: fontSize.md, color: colors.ink, fontWeight: '600' },
  section: { gap: spacing.md },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
  sectionHeading: { flex: 1, gap: 3 },
  sectionTitle: { fontSize: fontSize.lg, fontWeight: '800', color: colors.ink },
  sectionHint: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  noteBox: {
    flexDirection: 'row',
    gap: spacing.sm,
    alignItems: 'flex-start',
    backgroundColor: colors.sandPale,
    borderRadius: radius.sm,
    padding: spacing.md,
  },
  noteText: { flex: 1, fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 18 },
  muted: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  passkeyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  passkeyIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.purplePale,
    alignItems: 'center',
    justifyContent: 'center',
  },
  passkeyText: { flex: 1, gap: 2 },
  passkeyLabel: { fontSize: fontSize.sm, fontWeight: '700', color: colors.ink },
  passkeyMeta: { fontSize: fontSize.xs, color: colors.inkMuted },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  link: { fontSize: fontSize.sm, fontWeight: '700', color: colors.purpleDark },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.sm,
  },
  linkRowText: { flex: 1, fontSize: fontSize.md, color: colors.ink },
  version: {
    textAlign: 'center',
    fontSize: fontSize.xs,
    color: colors.inkFaint,
    marginTop: spacing.sm,
  },
  deleteLink: {
    textAlign: 'center',
    fontSize: fontSize.sm,
    fontWeight: '600',
    color: colors.danger,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  modalCard: {
    width: '100%',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.xl,
    gap: spacing.md,
  },
  modalTitle: { fontSize: fontSize.xl, fontWeight: '800', color: colors.ink },
  modalText: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  modalLabel: { fontSize: fontSize.xs, fontWeight: '700', color: colors.inkMuted, textTransform: 'uppercase', letterSpacing: 0.5 },
  modalInput: {
    minHeight: 52,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
    fontSize: fontSize.md,
    color: colors.ink,
  },
  modalActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  modalButton: { flex: 1 },
})
