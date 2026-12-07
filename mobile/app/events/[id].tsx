import { Ionicons } from '@expo/vector-icons'
import { File, Paths } from 'expo-file-system'
import ExpoFileSystem from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { Image } from 'expo-image'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/Button'
import { Chip } from '@/components/Chip'
import { LoadingView } from '@/components/LoadingView'
import { api, mediaUrl, where } from '@/lib/api'
import {
  decideVolunteerInvitation,
  loadMyVolunteerRequest,
  offerVolunteerHelp,
  withdrawVolunteerOffer,
  type MyVolunteerRequest,
} from '@/lib/events'
import {
  formatLongDate,
  formatPrice,
  formatTimeRange,
  isPast,
} from '@/lib/format'
import { mapEvent, type RawEvent } from '@/lib/map'
import { useAuth } from '@/providers/auth'
import { colors, fontSize, radius, spacing } from '@/theme'
import type { EventRow } from '@/types'

const ACCESSIBILITY_LABELS: Record<string, string> = {
  wheelchair_access: 'Bezbariérový přístup',
  induction_loop: 'Indukční smyčka',
  seating: 'Možnost sezení',
  accessible_wc: 'WC pro invalidy',
}

type MyEventRegistration = {
  id: string
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
}

type RawRegistration = {
  id: number
  status: MyEventRegistration['status']
}

export default function EventDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const {
    user,
    profile,
    isSuperAdmin,
    administeredMunicipalityIds,
  } = useAuth()

  const [event, setEvent] = useState<EventRow | null>(null)
  const [registration, setRegistration] = useState<MyEventRegistration | null>(null)
  const [volunteerRequest, setVolunteerRequest] = useState<MyVolunteerRequest | null>(null)
  const [contact, setContact] = useState<{ name: string | null; email: string | null; phone: string | null } | null>(null)
  const [categoryNames, setCategoryNames] = useState<Record<string, string>>({})
  const [offerOpen, setOfferOpen] = useState(false)
  const [offerMessage, setOfferMessage] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!id) return
    setError(null)
    try {
      // A signed-in viewer gets what their role lets them see (a draft, organizer ids); a visitor
      // reads the public, CDN-friendly copy. Falling back keeps a shared link working when the
      // authenticated read is refused for a reason the public one isn't.
      const rawEvent = await (async () => {
        if (user) {
          try {
            return await api.get<RawEvent>(`/events/${id}?depth=1`)
          } catch {
            return api.get<RawEvent>(`/events/${id}/public`, { auth: false })
          }
        }
        return api.get<RawEvent>(`/events/${id}/public`, { auth: false })
      })()
      const [categories, registrations, myVolunteerRequest] = await Promise.all([
        api
          .get<{ docs: { id: number; name: string }[] }>(
            '/event-categories?limit=200&depth=0&sort=name',
            { auth: false },
          )
          .catch(() => ({ docs: [] })),
        user
          ? api
              .get<{ docs: RawRegistration[] }>(
                `/registrations?${where({ event: id })}&${where({ user: user.id })}&limit=5&depth=0`,
              )
              .catch(() => ({ docs: [] }))
          : Promise.resolve({ docs: [] }),
        user
          ? loadMyVolunteerRequest(id, user.id).catch(() => null)
          : Promise.resolve(null),
      ])

      setEvent(mapEvent(rawEvent))
      setCategoryNames(
        Object.fromEntries(categories.docs.map((category) => [String(category.id), category.name])),
      )
      const current = registrations.docs.find((row) => row.status !== 'cancelled')
      setRegistration(current ? { id: String(current.id), status: current.status } : null)
      setVolunteerRequest(myVolunteerRequest)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Akci se nepodařilo načíst.')
    } finally {
      setLoading(false)
    }
  }, [id, user])

  useEffect(() => {
    void load()
  }, [load])

  // Who to call when signing up in the app is no longer possible. The endpoint answers 403 for
  // people who may not see it, which is exactly the case where the card simply stays hidden.
  useEffect(() => {
    if (!id || !user) {
      setContact(null)
      return
    }
    let active = true
    api
      .get<{ name: string | null; email: string | null; phone: string | null }>(
        `/events/${id}/organizer-contact`,
      )
      .then((row) => {
        if (active && (row.phone || row.email)) setContact(row)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [id, user, registration?.id])

  const register = async () => {
    if (!user || !event) return
    setBusy(true)
    try {
      const raw = await api.post<RawRegistration>(`/registrations?depth=0`, {
        event: Number(event.id),
        user: Number(user.id),
      })
      setRegistration({ id: String(raw.id), status: raw.status })
      Alert.alert(
        raw.status === 'approved' ? 'Jste přihlášeni' : 'Žádost odeslána',
        raw.status === 'approved'
          ? 'Těšíme se na vás. Podrobnosti najdete v Moje akce.'
          : 'Organizátor žádost potvrdí a dá vám vědět.',
      )
    } catch (cause) {
      Alert.alert(
        'Přihlášení se nepodařilo',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setBusy(false)
    }
  }

  const cancel = () => {
    if (!registration) return
    Alert.alert('Odhlásit se z akce?', 'Místo se uvolní dalším zájemcům.', [
      { text: 'Zůstat', style: 'cancel' },
      {
        text: 'Odhlásit',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setBusy(true)
            try {
              await api.patch(`/registrations/${registration.id}`, { status: 'cancelled' })
              setRegistration(null)
            } catch (cause) {
              Alert.alert(
                'Odhlášení se nepodařilo',
                cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
              )
            } finally {
              setBusy(false)
            }
          })()
        },
      },
    ])
  }

  const offerHelp = async () => {
    if (!event) return
    setBusy(true)
    try {
      await offerVolunteerHelp(event.id, offerMessage)
      setOfferOpen(false)
      setOfferMessage('')
      Alert.alert(
        'Nabídka odeslána',
        'Pořadatel vám dá vědět, jestli pomoc přijme.',
      )
      await load()
    } catch (cause) {
      Alert.alert(
        'Nabídku se nepodařilo odeslat',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setBusy(false)
    }
  }

  const withdrawOffer = () => {
    if (!volunteerRequest) return
    Alert.alert('Stáhnout nabídku pomoci?', 'Pořadatel už ji neuvidí.', [
      { text: 'Ponechat', style: 'cancel' },
      {
        text: 'Stáhnout',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setBusy(true)
            try {
              await withdrawVolunteerOffer(volunteerRequest.id)
              Alert.alert('Nabídka stažena')
              await load()
            } catch (cause) {
              Alert.alert(
                'Nabídku se nepodařilo stáhnout',
                cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
              )
            } finally {
              setBusy(false)
            }
          })()
        },
      },
    ])
  }

  const answerInvitation = (accept: boolean) => {
    if (!volunteerRequest) return
    Alert.alert(
      accept ? 'Přijmout pozvánku?' : 'Odmítnout pozvánku?',
      accept
        ? 'Budete na akci pomáhat jako dobrovolník.'
        : 'Pořadatel se dozví, že pomoc odmítáte.',
      [
        { text: 'Zpět', style: 'cancel' },
        {
          text: accept ? 'Přijmout' : 'Odmítnout',
          style: accept ? 'default' : 'destructive',
          onPress: () => {
            void (async () => {
              setBusy(true)
              try {
                await decideVolunteerInvitation(volunteerRequest.id, accept)
                Alert.alert(accept ? 'Pomáháte na akci' : 'Pozvánka odmítnuta')
                await load()
              } catch (cause) {
                Alert.alert(
                  'Rozhodnutí se nepodařilo uložit',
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

  const openMap = () => {
    if (!event) return
    const url =
      event.lat != null && event.lng != null
        ? `https://mapy.cz/turisticka?x=${event.lng}&y=${event.lat}&z=16`
        : `https://mapy.cz/zakladni?q=${encodeURIComponent(event.location_text)}`
    void Linking.openURL(url)
  }

  const share = () => {
    if (!event) return
    void Share.share({
      message: `${event.title} — ${formatLongDate(event.date_time)}, ${event.location_text}\nhttps://app.lonvita.cz/akce/${event.id}`,
    })
  }

  const shareCalendar = async () => {
    if (!event) return
    const start = new Date(event.date_time).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
    const end = event.end_date_time
      ? new Date(event.end_date_time).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
      : start
    const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Lonvita//Kalendář akcí//CS',
      'BEGIN:VEVENT',
      `UID:lonvita-${event.id}@lonvita.cz`,
      `DTSTAMP:${now}`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:${event.title}`,
      `DESCRIPTION:${event.description ?? ''}\\n\\nhttps://app.lonvita.cz/akce/${event.id}`,
      `LOCATION:${event.location_text ?? ''}`,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')
    const fileName = `lonvita-${event.id}.ics`
    const file = new File(Paths.cache, fileName)
    try {
      const encoder = new TextEncoder()
      const writable = file.writableStream()
      const writer = writable.getWriter()
      await writer.write(encoder.encode(ics))
      await writer.close()
      await Sharing.shareAsync(file.uri, {
        mimeType: 'text/calendar',
        dialogTitle: 'Přidat do kalendáře',
        UTI: 'public.calendar-ics-file',
      })
    } catch {
      Alert.alert('Kalendář se nepodařilo připravit', 'Zkuste to prosím znovu.')
    }
  }

  const categories = useMemo(
    () =>
      (event?.category_ids ?? [])
        .map((categoryId) => categoryNames[categoryId])
        .filter((name): name is string => Boolean(name)),
    [event?.category_ids, categoryNames],
  )

  if (loading) return <LoadingView label="Načítám akci…" />

  if (!event || error) {
    return (
      <View style={styles.errorScreen}>
        <Text style={styles.errorTitle}>Akce nenalezena</Text>
        <Text style={styles.errorMessage}>{error ?? 'Možná už byla zrušena nebo je jen pro přihlášené.'}</Text>
        <Button label="Zpět" variant="secondary" onPress={() => router.back()} />
      </View>
    )
  }

  const image = mediaUrl(event.image_url)
  const past = isPast(event.date_time)
  const cancelled = event.status === 'cancelled'
  const full = event.status === 'full'
  const canRegister = !past && !cancelled && !full
  const isEventOrganizer = Boolean(
    user &&
      (event.organizer_id === String(user.id) ||
        event.co_organizer_ids.includes(String(user.id))),
  )
  const isAdminOfMunicipality = Boolean(
    event.municipality_id && administeredMunicipalityIds.includes(event.municipality_id),
  )
  const coOrganizingNeighbour = event.co_organizations.some(
    (organization) =>
      organization.type === 'municipality' &&
      Boolean(organization.municipality_id) &&
      organization.municipality_id !== event.municipality_id &&
      administeredMunicipalityIds.includes(organization.municipality_id!),
  )
  // Registrations, attendance and messages belong to the event's own team (its organizer and the
  // obec it's filed under) — a neighbouring obec co-organizing it edits the event but doesn't
  // decide about its people, exactly like the web's /spravovat.
  const canManage = isEventOrganizer || isAdminOfMunicipality
  const canEdit = (canManage || isSuperAdmin || coOrganizingNeighbour) && event.status !== 'finished'

  // Someone from the volunteer pool may offer to help on an event that looks for volunteers —
  // the event's creator answers. A member of the event's own team already takes part.
  const started = new Date(event.date_time).getTime() <= Date.now()
  const obecRunsOrCoOrganizes =
    event.organization?.type === 'municipality' ||
    event.co_organizations.some(
      (organization) =>
        organization.type === 'municipality' &&
        organization.municipality_id === event.municipality_id,
    )
  const runsItForObec = isAdminOfMunicipality && obecRunsOrCoOrganizes
  const takesPartAutomatically = isEventOrganizer || runsItForObec || coOrganizingNeighbour
  const canOfferHelp = Boolean(
    user &&
      event.is_volunteering &&
      profile?.is_volunteer &&
      !takesPartAutomatically &&
      !cancelled &&
      !past,
  )
  const volunteerStillOpen = volunteerRequest?.status === 'pending' && !started
  const pendingOffer =
    volunteerStillOpen && volunteerRequest?.kind === 'application' ? volunteerRequest : null
  const pendingInvitation =
    volunteerStillOpen && volunteerRequest?.kind === 'invitation' ? volunteerRequest : null

  const actionLabel = (() => {
    if (cancelled) return 'Akce byla zrušena'
    if (past) return 'Akce už proběhla'
    if (full && canOfferHelp && !registration) return 'Nabídnout pomoc'
    if (full) return 'Kapacita je plná'
    if (registration?.status === 'pending') return 'Zrušit žádost'
    if (registration?.status === 'approved') return 'Odhlásit se'
    return event.registration_approval_mode === 'auto' ? 'Přihlásit se' : 'Požádat o místo'
  })()

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: 140 + insets.bottom }}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.hero}>
          {image ? (
            <Image source={{ uri: image }} style={styles.heroImage} contentFit="cover" transition={180} />
          ) : (
            <View style={[styles.heroImage, styles.heroFallback]}>
              <Ionicons name="leaf-outline" size={44} color={colors.purpleLight} />
            </View>
          )}
          <View style={[styles.heroBar, { paddingTop: insets.top + spacing.sm }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Zpět"
              onPress={() => router.back()}
              style={styles.circleButton}
            >
              <Ionicons name="arrow-back" size={22} color={colors.ink} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sdílet akci"
              onPress={share}
              style={styles.circleButton}
            >
              <Ionicons name="share-outline" size={21} color={colors.ink} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Přidat do kalendáře"
              onPress={() => void shareCalendar()}
              style={styles.circleButton}
            >
              <Ionicons name="calendar-outline" size={21} color={colors.ink} />
            </Pressable>
          </View>
        </View>

        <View style={styles.body}>
          <View style={styles.chips}>
            {event.is_draft ? <Chip label="Koncept" tone="neutral" /> : null}
            {cancelled ? <Chip label="Zrušeno" tone="danger" /> : null}
            {past && !cancelled ? <Chip label="Proběhlo" tone="neutral" /> : null}
            {full && !past && !cancelled ? <Chip label="Obsazeno" tone="warning" /> : null}
            {event.is_volunteering ? <Chip label="Hledá dobrovolníky" tone="success" /> : null}
            {event.is_paid ? <Chip label={formatPrice(event.price_cents)} tone="warning" /> : null}
            {categories.map((name) => (
              <Chip key={name} label={name} tone="purple" />
            ))}
          </View>

          <Text style={styles.title}>{event.title}</Text>

          <View style={styles.factList}>
            <Fact icon="calendar-outline" text={formatLongDate(event.date_time)} />
            <Fact
              icon="time-outline"
              text={formatTimeRange(event.date_time, event.end_date_time)}
            />
            <Fact icon="location-outline" text={event.location_text} onPress={openMap} link />
            <Fact icon="people-outline" text={`Kapacita ${event.capacity} míst`} />
          </View>

          {event.organization ? (
            <View style={styles.organizer}>
              <View style={styles.organizerIcon}>
                <Ionicons name="people" size={18} color={colors.purpleDark} />
              </View>
              <View style={styles.organizerText}>
                <Text style={styles.organizerLabel}>Pořádá</Text>
                <Text style={styles.organizerName}>{event.organization.name}</Text>
              </View>
            </View>
          ) : null}

          {canEdit || canManage ? (
            <View style={styles.adminPanel}>
              <View style={styles.adminText}>
                <Text style={styles.adminTitle}>
                  {isEventOrganizer || isAdminOfMunicipality || coOrganizingNeighbour
                    ? 'Tuto akci spravujete'
                    : 'Správa akce'}
                </Text>
                <Text style={styles.adminHint}>
                  {isEventOrganizer && !isAdminOfMunicipality
                    ? 'Jako pořadatel vidíte přihlášené, docházku i zprávy.'
                    : 'Jako správce obce můžete akci upravit a spravovat přihlášené.'}
                </Text>
              </View>
              <View style={styles.adminActions}>
                {canEdit ? (
                  <Button
                    label="Upravit"
                    size="sm"
                    variant="secondary"
                    icon="create-outline"
                    onPress={() => router.push(`/events/edit/${event.id}`)}
                    style={styles.adminButton}
                  />
                ) : null}
                {canManage ? (
                  <Button
                    label="Spravovat"
                    size="sm"
                    variant="ghost"
                    icon="settings-outline"
                    onPress={() => router.push(`/events/manage/${event.id}`)}
                    style={styles.adminButton}
                  />
                ) : null}
              </View>
            </View>
          ) : null}

          {event.is_draft && canEdit ? (
            <View style={styles.draftBanner}>
              <Text style={styles.draftBannerText}>
                Koncept — akci vidíte jen vy. Přihlašovat se na ni půjde po zveřejnění.
              </Text>
              <Button
                label="Dokončit a zveřejnit"
                size="sm"
                onPress={() => router.push(`/events/edit/${event.id}`)}
              />
            </View>
          ) : null}

          {contact ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Kontaktovat pořadatele</Text>
              <View style={styles.contactCard}>
                {contact.name ? <Text style={styles.contactName}>{contact.name}</Text> : null}
                {contact.phone ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Zavolat ${contact.name ?? 'pořadateli'}`}
                    onPress={() => void Linking.openURL(`tel:${contact.phone!.replace(/\s/g, '')}`)}
                    style={styles.contactRow}
                  >
                    <View style={[styles.contactIcon, styles.contactIconPrimary]}>
                      <Ionicons name="call" size={18} color="#FFFFFF" />
                    </View>
                    <View style={styles.contactText}>
                      <Text style={styles.contactLabel}>Zavolat</Text>
                      <Text style={styles.contactValue}>{contact.phone}</Text>
                    </View>
                  </Pressable>
                ) : null}
                {contact.email ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Napsat pořadateli e-mail"
                    onPress={() => void Linking.openURL(`mailto:${contact.email}`)}
                    style={styles.contactRow}
                  >
                    <View style={styles.contactIcon}>
                      <Ionicons name="mail" size={18} color={colors.purpleDark} />
                    </View>
                    <View style={styles.contactText}>
                      <Text style={styles.contactLabel}>Napsat e-mail</Text>
                      <Text style={styles.contactValue}>{contact.email}</Text>
                    </View>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : null}

          {event.description ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>O akci</Text>
              <Text style={styles.description}>{event.description}</Text>
            </View>
          ) : null}

          {event.accessibility_tags.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Přístupnost</Text>
              <View style={styles.chips}>
                {event.accessibility_tags.map((tag) => (
                  <Chip key={tag} label={ACCESSIBILITY_LABELS[tag] ?? tag} tone="success" />
                ))}
              </View>
            </View>
          ) : null}

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Registrace</Text>
            <Text style={styles.registrationText}>
              {event.registration_approval_mode === 'auto'
                ? 'Přihlášení je okamžité, dokud je volné místo.'
                : 'Po přihlášení místo potvrdí organizátor.'}
            </Text>
            {registration ? (
              <View style={styles.registrationState}>
                <Ionicons
                  name={registration.status === 'approved' ? 'checkmark-circle' : 'time'}
                  size={19}
                  color={registration.status === 'approved' ? colors.success : colors.warning}
                />
                <Text style={styles.registrationStateText}>
                  {registration.status === 'approved'
                    ? 'Jste přihlášeni.'
                    : 'Žádost čeká na potvrzení organizátora.'}
                </Text>
              </View>
            ) : null}
          </View>

          {event.is_volunteering ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Pomoc s akcí</Text>
              {pendingOffer ? (
                <View style={styles.volunteerCard}>
                  <Ionicons name="time-outline" size={20} color={colors.warning} />
                  <View style={styles.volunteerText}>
                    <Text style={styles.volunteerTitle}>Nabídka čeká na pořadatele</Text>
                    <Text style={styles.volunteerHint}>
                      Pořadatel se ozve, jakmile se rozhodne.
                    </Text>
                  </View>
                  <Button
                    label="Stáhnout"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onPress={withdrawOffer}
                  />
                </View>
              ) : pendingInvitation ? (
                <View style={styles.volunteerCard}>
                  <Ionicons name="hand-left-outline" size={20} color={colors.purpleDark} />
                  <View style={styles.volunteerText}>
                    <Text style={styles.volunteerTitle}>Pozvánka pomáhat</Text>
                    <Text style={styles.volunteerHint}>
                      Pořadatel vás zve jako dobrovolníka na tuhle akci.
                    </Text>
                  </View>
                  <View style={styles.volunteerActions}>
                    <Button
                      label="Přijmout"
                      size="sm"
                      loading={busy}
                      onPress={() => answerInvitation(true)}
                    />
                    <Button
                      label="Odmítnout"
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onPress={() => answerInvitation(false)}
                    />
                  </View>
                </View>
              ) : canOfferHelp ? (
                <View style={styles.volunteerCard}>
                  <Ionicons name="hand-left-outline" size={20} color={colors.purpleDark} />
                  <View style={styles.volunteerText}>
                    <Text style={styles.volunteerTitle}>Máte chuť pomoci?</Text>
                    <Text style={styles.volunteerHint}>
                      Jste dobrovolník — nabídněte pořadateli pomoc s akcí.
                    </Text>
                  </View>
                  <Button
                    label="Nabídnout pomoc"
                    size="sm"
                    variant="secondary"
                    onPress={() => setOfferOpen(true)}
                  />
                </View>
              ) : volunteerRequest?.kind === 'application' &&
                volunteerRequest.status === 'declined' ? (
                <Text style={styles.registrationText}>
                  Pořadatel vaši poslední nabídku pomoci odmítl.
                </Text>
              ) : (
                <Text style={styles.registrationText}>
                  Dobrovolníky na tuhle akci zve pořadatel z poolu dobrovolníků.
                </Text>
              )}
            </View>
          ) : null}
        </View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
        {registration ? (
          <Button
            label={actionLabel}
            variant="secondary"
            onPress={cancel}
            loading={busy}
            disabled={busy}
          />
        ) : (
          <Button
            label={actionLabel}
            onPress={() => {
              if (!user) {
                router.push('/(auth)/login')
                return
              }
              if (full && canOfferHelp) {
                setOfferOpen(true)
                return
              }
              void register()
            }}
            loading={busy}
            disabled={busy || (!canRegister && !(full && canOfferHelp))}
          />
        )}
      </View>

      <Modal
        visible={offerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!busy) setOfferOpen(false)
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Nabídnout pomoc</Text>
            <Text style={styles.modalHint}>
              Pořadatel uvidí vaši nabídku i hodnocení od jiných akcí. Napište mu, s čím
              můžete pomoci.
            </Text>
            <TextInput
              value={offerMessage}
              onChangeText={setOfferMessage}
              placeholder="Např. Pomohu s přípravou sálu a občerstvením."
              placeholderTextColor={colors.inkFaint}
              multiline
              numberOfLines={4}
              maxLength={1000}
              style={styles.modalInput}
            />
            <View style={styles.modalActions}>
              <Button
                label="Zpět"
                variant="ghost"
                disabled={busy}
                onPress={() => setOfferOpen(false)}
                style={styles.modalButton}
              />
              <Button
                label="Odeslat nabídku"
                loading={busy}
                onPress={() => void offerHelp()}
                style={styles.modalButton}
              />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  )
}

function Fact({
  icon,
  text,
  onPress,
  link,
}: {
  icon: keyof typeof Ionicons.glyphMap
  text: string
  onPress?: () => void
  link?: boolean
}) {
  return (
    <Pressable
      disabled={!onPress}
      onPress={onPress}
      accessibilityRole={link ? 'link' : undefined}
      style={styles.fact}
    >
      <Ionicons name={icon} size={19} color={colors.purpleDark} />
      <Text style={[styles.factText, link && styles.factLink]}>{text}</Text>
      {link ? <Ionicons name="open-outline" size={15} color={colors.inkFaint} /> : null}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  hero: { height: 290, backgroundColor: colors.sandPale },
  heroImage: { width: '100%', height: '100%' },
  heroFallback: { alignItems: 'center', justifyContent: 'center' },
  heroBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
  },
  circleButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255,255,255,0.94)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    gap: spacing.lg,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  title: {
    fontSize: fontSize.xxl,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: -0.7,
    lineHeight: 35,
  },
  factList: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.xs,
  },
  fact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
  },
  factText: { flex: 1, fontSize: fontSize.sm, color: colors.ink, lineHeight: 20 },
  factLink: { color: colors.purpleDark, fontWeight: '600' },
  organizer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  organizerIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.purplePale,
    alignItems: 'center',
    justifyContent: 'center',
  },
  organizerText: { gap: 1 },
  organizerLabel: { fontSize: fontSize.xs, color: colors.inkMuted },
  organizerName: { fontSize: fontSize.sm, fontWeight: '700', color: colors.ink },
  adminPanel: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  adminText: { gap: 2 },
  adminTitle: { fontSize: fontSize.sm, fontWeight: '800', color: colors.ink },
  adminHint: { fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 18 },
  adminActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  adminButton: { flexGrow: 1 },
  draftBanner: {
    backgroundColor: colors.warningPale,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  draftBannerText: { fontSize: fontSize.sm, color: colors.warning, lineHeight: 20 },
  section: { gap: spacing.sm },
  sectionTitle: { fontSize: fontSize.lg, fontWeight: '800', color: colors.ink },
  contactCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.sm,
    gap: spacing.xs,
  },
  contactName: {
    fontSize: fontSize.sm,
    fontWeight: '700',
    color: colors.ink,
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xs,
  },
  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.sm,
    borderRadius: radius.md,
  },
  contactIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.purplePale,
    alignItems: 'center',
    justifyContent: 'center',
  },
  contactIconPrimary: { backgroundColor: colors.purple },
  contactText: { flex: 1, gap: 1 },
  contactLabel: { fontSize: fontSize.xs, color: colors.inkMuted },
  contactValue: {
    fontSize: fontSize.md,
    fontWeight: '700',
    color: colors.purpleDark,
    lineHeight: 21,
  },
  description: { fontSize: fontSize.md, lineHeight: 24, color: colors.inkMuted },
  registrationText: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  registrationState: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.sm,
    padding: spacing.md,
  },
  registrationStateText: { flex: 1, fontSize: fontSize.sm, color: colors.ink },
  volunteerCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  volunteerText: { gap: 2 },
  volunteerTitle: { fontSize: fontSize.sm, fontWeight: '800', color: colors.ink },
  volunteerHint: { fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 18 },
  volunteerActions: { flexDirection: 'row', gap: spacing.sm },
  modalOverlay: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  modalTitle: { fontSize: fontSize.lg, fontWeight: '800', color: colors.ink },
  modalHint: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  modalInput: {
    minHeight: 110,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    fontSize: fontSize.sm,
    color: colors.ink,
    textAlignVertical: 'top',
  },
  modalActions: { flexDirection: 'row', gap: spacing.sm },
  modalButton: { flex: 1 },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
  },
  errorScreen: {
    flex: 1,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    gap: spacing.md,
  },
  errorTitle: { fontSize: fontSize.xl, fontWeight: '800', color: colors.ink },
  errorMessage: { fontSize: fontSize.sm, color: colors.inkMuted, textAlign: 'center', lineHeight: 20 },
})
