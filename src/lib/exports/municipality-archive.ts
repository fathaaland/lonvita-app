import type { Payload } from 'payload'

import { notDeleted } from '@/collections/shared/softDelete'
import { APP_TIME_ZONE } from '@/lib/date'
import { relationId } from '@/lib/relations'

import { loadMediaFile } from './media-files'
import { zipFiles } from './zip'

/**
 * Everything the obec has in Lonvita, for it to take along when its contract ends (GDPR čl. 28(3)(g):
 * we process it for the obec, which is the controller; the scope is the contract's čl. 13.3) — or just
 * to keep. A ZIP of CSVs (its settings, events, sign-ups with attendance and excuses, ratings,
 * volunteering, organizations, roles, messages, monthly statistics) and the photos. People by name
 * only: e-mails and phone numbers are their account data, not the obec's. What participants said about
 * an event goes without a name.
 */

const STATUS: Record<string, string> = {
  active: 'aktivní',
  full: 'plná',
  finished: 'proběhla',
  cancelled: 'zrušená',
  pending: 'čeká',
  approved: 'schváleno',
  rejected: 'zamítnuto',
}
const ATTENDANCE: Record<string, string> = {
  not_marked: 'neoznačeno',
  attended: 'přišel/přišla',
  no_show: 'nepřišel/nepřišla',
  excused: 'omluven(a)',
}
const ROLES: Record<string, string> = {
  municipality_admin: 'admin obce',
  organizer: 'organizátor',
  participant: 'účastník',
  volunteer: 'dobrovolník',
}

const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('cs-CZ', { timeZone: APP_TIME_ZONE }) : '')

/** A cell starting with = + - @ is a formula to Excel — kept as text (the same as buildEventsCsv). */
const cell = (v: unknown) => {
  const text = v == null ? '' : String(v)
  return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`
}
/** With a BOM — Excel reads it as UTF-8, diacritics intact. */
const csv = (header: string[], rows: unknown[][]) =>
  Buffer.from(`﻿${[header, ...rows].map((r) => r.map(cell).join(',')).join('\n')}`, 'utf-8')

const IN_CHUNKS = 500
/** Photos in one archive — it is put together in the worker's memory. The rest is only listed. */
const PHOTOS_MAX_BYTES = 200 * 1024 * 1024

const ORGANIZATION_TYPES: Record<string, string> = {
  business: 'podnik',
  association: 'spolek',
  individual: 'jednotlivec',
  municipality: 'obec',
}
const ANSWERS: Record<string, string> = {
  pending: 'čeká',
  accepted: 'přijato',
  declined: 'odmítnuto',
  withdrawn: 'staženo',
}
const ACCESSIBILITY: Record<string, string> = {
  wheelchair_access: 'bezbariérový přístup',
  induction_loop: 'indukční smyčka',
  seating: 'místa k sezení',
  accessible_wc: 'bezbariérové WC',
}
const yesNo = (value: boolean | null | undefined) => (value == null ? '' : value ? 'ano' : 'ne')

export async function buildMunicipalityArchive(
  payload: Payload,
  municipalityId: string,
  now: Date = new Date(),
): Promise<{ body: Buffer; municipalityName: string }> {
  const find = <T>(args: Parameters<Payload['find']>[0]) =>
    payload.find({ depth: 0, pagination: false, overrideAccess: true, ...args }) as unknown as Promise<{ docs: T[] }>

  const municipality = await payload.findByID({
    collection: 'municipalities',
    id: municipalityId,
    depth: 0,
    overrideAccess: true,
  })
  type EventDoc = {
    id: number
    title: string
    description?: string | null
    lat?: number | null
    lng?: number | null
    accessibilityTags?: string[] | null
    registrationApprovalMode?: string | null
    priceCents?: number | null
    coOrganizations?: unknown[] | null
    image?: unknown
    dateTime: string
    endDateTime?: string | null
    locationText?: string | null
    capacity?: number | null
    status?: string | null
    isDraft?: boolean | null
    isPaid?: boolean | null
    isVolunteering?: boolean | null
    organizer?: unknown
    organization?: unknown
    categories?: unknown[] | null
    createdAt: string
  }
  const [events, organizations, roles, categories] = await Promise.all([
    find<EventDoc>({
      collection: 'events',
      where: { and: [{ municipality: { equals: municipalityId } }, notDeleted] },
      sort: 'dateTime',
    }),
    find<{
      id: number
      name: string
      description?: string | null
      type?: string | null
      owner?: unknown
      avatar?: unknown
      createdAt: string
    }>({
      collection: 'organizations',
      where: { and: [{ municipality: { equals: municipalityId } }, notDeleted] },
      sort: 'name',
    }),
    find<{ user?: unknown; role?: string | null; volunteerAccess?: boolean | null; createdAt: string }>({
      collection: 'user-roles',
      where: { municipality: { equals: municipalityId } },
      sort: 'createdAt',
    }),
    find<{ id: number; name: string }>({ collection: 'event-categories' }),
  ])
  // Cancelled events stay in the obec's record — only someone's unpublished draft is theirs alone.
  const eventDocs = events.docs.filter((e) => !e.isDraft)

  type RegistrationDoc = {
    id: number
    excuseMessage?: string | null
    cancelledAt?: string | null
    event?: unknown
    user?: unknown
    status?: string | null
    role?: string | null
    attendanceStatus?: string | null
    selfCancelled?: boolean | null
    createdAt: string
  }
  const registrations: RegistrationDoc[] = []
  const eventIds = eventDocs.map((e) => e.id)
  for (let i = 0; i < eventIds.length; i += IN_CHUNKS) {
    const chunk = await find<RegistrationDoc>({
      collection: 'registrations',
      where: { event: { in: eventIds.slice(i, i + IN_CHUNKS) } },
      sort: 'createdAt',
    })
    registrations.push(...chunk.docs)
  }

  type FeedbackDoc = {
    registration?: unknown
    satisfactionRating: number
    feltWelcomeRating?: number | null
    metSomeoneNew?: boolean | null
    cameAlone?: boolean | null
    comment?: string | null
    createdAt: string
  }
  const feedback: FeedbackDoc[] = []
  const registrationIds = registrations.map((r) => r.id)
  for (let i = 0; i < registrationIds.length; i += IN_CHUNKS) {
    const chunk = await find<FeedbackDoc>({
      collection: 'event-feedback',
      where: { and: [{ registration: { in: registrationIds.slice(i, i + IN_CHUNKS) } }, notDeleted] },
      sort: 'createdAt',
    })
    feedback.push(...chunk.docs)
  }
  type RatingDoc = {
    event?: unknown
    volunteer?: unknown
    ratedBy?: unknown
    rating: number
    comment?: string | null
    createdAt: string
  }
  type OfferDoc = {
    kind: string
    event?: unknown
    volunteer?: unknown
    invitedBy?: unknown
    message?: string | null
    status: string
    createdAt: string
  }
  const ratings: RatingDoc[] = []
  const offers: OfferDoc[] = []
  for (let i = 0; i < eventIds.length; i += IN_CHUNKS) {
    const event = { in: eventIds.slice(i, i + IN_CHUNKS) }
    const [ratingChunk, offerChunk] = await Promise.all([
      find<RatingDoc>({ collection: 'volunteer-ratings', where: { and: [{ event }, notDeleted] }, sort: 'createdAt' }),
      find<OfferDoc>({ collection: 'volunteer-invitations', where: { event }, sort: 'createdAt' }),
    ])
    ratings.push(...ratingChunk.docs)
    offers.push(...offerChunk.docs)
  }
  const ofObec = { municipality: { equals: municipalityId } }
  const [requests, poolInvitations, messages, snapshots] = await Promise.all([
    find<{
      user?: unknown
      kind?: string | null
      organizationName?: string | null
      reason?: string | null
      status: string
      reviewedBy?: unknown
      reviewedAt?: string | null
      createdAt: string
    }>({
      collection: 'organizer-requests',
      where: ofObec,
      sort: 'createdAt',
    }),
    find<{ user?: unknown; invitedBy?: unknown; message?: string | null; status: string; createdAt: string }>({
      collection: 'pool-invitations',
      where: ofObec,
      sort: 'createdAt',
    }),
    find<{
      title: string
      message: string
      sentBy?: unknown
      recipients?: number | null
      sentAt?: string | null
      createdAt: string
    }>({
      collection: 'resident-messages',
      where: ofObec,
      sort: 'createdAt',
    }),
    find<{ month: string; activeUsers: number }>({ collection: 'active-user-snapshots', where: ofObec, sort: 'month' }),
  ])

  const userIds = [
    ...new Set(
      [
        ...eventDocs.map((e) => relationId(e.organizer)),
        ...registrations.map((r) => relationId(r.user)),
        ...organizations.docs.map((o) => relationId(o.owner)),
        ...roles.docs.map((r) => relationId(r.user)),
        ...ratings.flatMap((r) => [relationId(r.volunteer), relationId(r.ratedBy)]),
        ...offers.flatMap((o) => [relationId(o.volunteer), relationId(o.invitedBy)]),
        ...requests.docs.flatMap((r) => [relationId(r.user), relationId(r.reviewedBy)]),
        ...poolInvitations.docs.flatMap((i) => [relationId(i.user), relationId(i.invitedBy)]),
        ...messages.docs.map((m) => relationId(m.sentBy)),
      ].filter((id): id is string => id !== null),
    ),
  ]
  const names = new Map<string, string>()
  for (let i = 0; i < userIds.length; i += IN_CHUNKS) {
    const profiles = await find<{ user?: unknown; fullName?: string | null }>({
      collection: 'profiles',
      where: { user: { in: userIds.slice(i, i + IN_CHUNKS) } },
      select: { user: true, fullName: true },
    })
    for (const p of profiles.docs) {
      const id = relationId(p.user)
      if (id) names.set(id, p.fullName?.trim() || 'Bez jména')
    }
  }
  const nameOf = (user: unknown) => {
    const id = relationId(user)
    return id ? (names.get(id) ?? 'Smazaný účet') : ''
  }
  const categoryName = new Map(categories.docs.map((c) => [String(c.id), c.name]))
  const organizationName = new Map(organizations.docs.map((o) => [String(o.id), o.name]))
  const eventTitle = new Map(eventDocs.map((e) => [String(e.id), e.title]))

  const eventOfRegistration = new Map(registrations.map((r) => [String(r.id), relationId(r.event) ?? '']))

  // The photos: each once, under the name of what it belongs to.
  const photoOf = new Map<string, string>()
  for (const e of eventDocs) {
    const id = relationId(e.image)
    if (id) photoOf.set(id, `akce ${e.id}: ${e.title}`)
  }
  for (const o of organizations.docs) {
    const id = relationId(o.avatar)
    if (id && !photoOf.has(id)) photoOf.set(id, `organizace: ${o.name}`)
  }
  const photos: { name: string; body: Buffer }[] = []
  const photoRows: unknown[][] = []
  let photoBytes = 0
  const photoIds = [...photoOf.keys()]
  for (let i = 0; i < photoIds.length; i += IN_CHUNKS) {
    const media = await find<{
      id: number
      alt?: string | null
      filename?: string | null
      prefix?: string | null
      filesize?: number | null
    }>({
      collection: 'media',
      where: { id: { in: photoIds.slice(i, i + IN_CHUNKS) } },
    })
    for (const m of media.docs) {
      if (!m.filename) continue
      const fits = photoBytes + (m.filesize ?? 0) <= PHOTOS_MAX_BYTES
      const body = fits ? await loadMediaFile(m.filename, m.prefix) : null
      const name = `fotky/${m.id}-${m.filename.replace(/[^\w.-]+/g, '_')}`
      if (body) {
        photos.push({ name, body })
        photoBytes += body.length
      }
      photoRows.push([
        body ? name : '',
        photoOf.get(String(m.id)) ?? '',
        m.alt ?? '',
        body ? 'v archivu' : fits ? 'soubor se nepodařilo načíst' : 'nevešla se, vyžádejte si ji na info@lonvita.cz',
      ])
    }
  }

  // By the month the event started — cancelled events aside.
  const months = new Map<string, { events: number; signUps: number; attended: number; volunteers: number }>()
  const monthOf = new Map<string, string>()
  for (const e of eventDocs) {
    if (e.status === 'cancelled') continue
    const month = new Date(e.dateTime).toLocaleDateString('sv-SE', { timeZone: APP_TIME_ZONE }).slice(0, 7)
    monthOf.set(String(e.id), month)
    const row = months.get(month) ?? { events: 0, signUps: 0, attended: 0, volunteers: 0 }
    row.events++
    months.set(month, row)
  }
  for (const r of registrations) {
    const row = months.get(monthOf.get(relationId(r.event) ?? '') ?? '')
    if (!row || r.status !== 'approved') continue
    row.signUps++
    if (r.role === 'volunteer') row.volunteers++
    if (r.attendanceStatus === 'attended') row.attended++
  }
  const usersIn = new Map(snapshots.docs.map((s) => [s.month, s.activeUsers]))
  const statistics = [...new Set([...months.keys(), ...usersIn.keys()])].sort().map((month) => {
    const row = months.get(month)
    return [month, row?.events ?? 0, row?.signUps ?? 0, row?.attended ?? 0, row?.volunteers ?? 0, usersIn.get(month) ?? '']
  })

  const files = [
    {
      name: 'obec.csv',
      body: csv(
        ['Údaj', 'Hodnota'],
        [
          ['Název', municipality.name],
          ['Popis', municipality.description ?? ''],
          ['Střed obce (šířka)', municipality.lat],
          ['Střed obce (délka)', municipality.lng],
          ['Okruh akcí (km)', municipality.eventRadiusKm ?? ''],
          ['Akce zakládá', municipality.rulesForCreation === 'municipality_only' ? 'jen obec' : 'obec a schválení organizátoři'],
          ['SMS při zrušení akce', yesNo(municipality.smsEnabled)],
          ['Načítání akcí z webu', yesNo(municipality.importAiEnabled)],
        ],
      ),
    },
    {
      name: 'akce.csv',
      body: csv(
        [
          'ID',
          'Název',
          'Začátek',
          'Konec',
          'Místo',
          'Kategorie',
          'Pořadatel',
          'Organizace',
          'Kapacita',
          'Stav',
          'Placená',
          'Dobrovolnická',
          'Založeno',
          'Popis',
          'Šířka',
          'Délka',
          'Přístupnost',
          'Cena (Kč)',
          'Schvalování přihlášek',
          'Spolupořadatelé',
        ],
        eventDocs.map((e) => [
          e.id,
          e.title,
          when(e.dateTime),
          when(e.endDateTime),
          e.locationText ?? '',
          (e.categories ?? [])
            .map((c) => categoryName.get(relationId(c) ?? ''))
            .filter(Boolean)
            .join(', '),
          nameOf(e.organizer),
          organizationName.get(relationId(e.organization) ?? '') ?? '',
          e.capacity ?? '',
          STATUS[e.status ?? ''] ?? e.status ?? '',
          e.isPaid ? 'ano' : 'ne',
          e.isVolunteering ? 'ano' : 'ne',
          when(e.createdAt),
          e.description ?? '',
          e.lat ?? '',
          e.lng ?? '',
          (e.accessibilityTags ?? []).map((t) => ACCESSIBILITY[t] ?? t).join(', '),
          e.isPaid && e.priceCents != null ? e.priceCents / 100 : '',
          e.registrationApprovalMode === 'manual' ? 'ručně' : 'automaticky',
          (e.coOrganizations ?? []).map((o) => organizationName.get(relationId(o) ?? '') ?? 'organizace jiné obce').join(', '),
        ]),
      ),
    },
    {
      name: 'prihlasky.csv',
      body: csv(
        ['ID akce', 'Akce', 'Jméno', 'Role', 'Stav', 'Odhlásil(a) se sám/sama', 'Docházka', 'Přihlášeno', 'Omluva', 'Zrušeno'],
        registrations.map((r) => [
          relationId(r.event) ?? '',
          eventTitle.get(relationId(r.event) ?? '') ?? '',
          nameOf(r.user),
          ROLES[r.role ?? ''] ?? r.role ?? '',
          r.status === 'cancelled' ? 'zrušeno' : (STATUS[r.status ?? ''] ?? r.status ?? ''),
          r.selfCancelled ? 'ano' : '',
          ATTENDANCE[r.attendanceStatus ?? ''] ?? '',
          when(r.createdAt),
          r.excuseMessage ?? '',
          when(r.cancelledAt),
        ]),
      ),
    },
    {
      name: 'organizace.csv',
      body: csv(
        ['Název', 'Typ', 'Správce', 'Založeno', 'Popis'],
        organizations.docs.map((o) => [
          o.name,
          ORGANIZATION_TYPES[o.type ?? ''] ?? o.type ?? '',
          nameOf(o.owner),
          when(o.createdAt),
          o.description ?? '',
        ]),
      ),
    },
    {
      name: 'role.csv',
      body: csv(
        ['Jméno', 'Role', 'Od', 'Přístup k dobrovolníkům'],
        roles.docs.map((r) => [
          nameOf(r.user),
          ROLES[r.role ?? ''] ?? r.role ?? '',
          when(r.createdAt),
          yesNo(r.role === 'municipality_admin' || r.volunteerAccess === true),
        ]),
      ),
    },
    {
      name: 'zadosti-organizatoru.csv',
      body: csv(
        ['Jméno', 'Žádost', 'Organizace', 'Zdůvodnění', 'Stav', 'Vyřídil(a)', 'Vyřízeno', 'Podáno'],
        requests.docs.map((r) => [
          nameOf(r.user),
          r.kind === 'volunteer_access' ? 'přístup k dobrovolníkům' : 'role organizátora',
          r.organizationName ?? '',
          r.reason ?? '',
          STATUS[r.status] ?? r.status,
          nameOf(r.reviewedBy),
          when(r.reviewedAt),
          when(r.createdAt),
        ]),
      ),
    },
    {
      name: 'hodnoceni-akci.csv',
      body: csv(
        [
          'ID akce',
          'Akce',
          'Spokojenost (1–5)',
          'Cítil(a) se vítaný/á (1–5)',
          'Poznal(a) někoho nového',
          'Přišel/přišla sám/sama',
          'Komentář',
          'Vloženo',
        ],
        feedback.map((f) => {
          const eventId = eventOfRegistration.get(relationId(f.registration) ?? '') ?? ''
          return [
            eventId,
            eventTitle.get(eventId) ?? '',
            f.satisfactionRating,
            f.feltWelcomeRating ?? '',
            yesNo(f.metSomeoneNew),
            yesNo(f.cameAlone),
            f.comment ?? '',
            when(f.createdAt),
          ]
        }),
      ),
    },
    {
      name: 'dobrovolnici-nabidky.csv',
      body: csv(
        ['Typ', 'ID akce', 'Akce', 'Dobrovolník', 'Od koho', 'Zpráva', 'Stav', 'Datum'],
        [
          ...offers.map((o) => [
            o.kind === 'application' ? 'nabídka pomoci' : 'pozvánka na akci',
            relationId(o.event) ?? '',
            eventTitle.get(relationId(o.event) ?? '') ?? '',
            nameOf(o.volunteer),
            nameOf(o.invitedBy),
            o.message ?? '',
            ANSWERS[o.status] ?? o.status,
            when(o.createdAt),
          ]),
          ...poolInvitations.docs.map((i) => [
            'pozvánka mezi dobrovolníky',
            '',
            '',
            nameOf(i.user),
            nameOf(i.invitedBy),
            i.message ?? '',
            ANSWERS[i.status] ?? i.status,
            when(i.createdAt),
          ]),
        ],
      ),
    },
    {
      name: 'dobrovolnici-hodnoceni.csv',
      body: csv(
        ['ID akce', 'Akce', 'Dobrovolník', 'Hodnotil(a)', 'Hodnocení (1–5)', 'Komentář', 'Datum'],
        ratings.map((r) => [
          relationId(r.event) ?? '',
          eventTitle.get(relationId(r.event) ?? '') ?? '',
          nameOf(r.volunteer),
          nameOf(r.ratedBy),
          r.rating,
          r.comment ?? '',
          when(r.createdAt),
        ]),
      ),
    },
    {
      name: 'zpravy-obyvatelum.csv',
      body: csv(
        ['Předmět', 'Zpráva', 'Odeslal(a)', 'Příjemců', 'Odesláno'],
        messages.docs.map((m) => [m.title, m.message, nameOf(m.sentBy), m.recipients ?? '', when(m.sentAt ?? m.createdAt)]),
      ),
    },
    {
      name: 'statistiky.csv',
      body: csv(
        ['Měsíc', 'Akcí', 'Přihlášených', 'Přišlo', 'Z toho dobrovolníků (přihlášených)', 'Aktivních uživatelů'],
        statistics,
      ),
    },
    { name: 'fotky.csv', body: csv(['Soubor', 'Patří k', 'Popis', 'Stav'], photoRows) },
    ...photos,
    {
      name: 'README.txt',
      body: Buffer.from(
        [
          `Data obce ${municipality.name} z Lonvity, stažená ${when(now.toISOString())}.`,
          '',
          'obec.csv                   — údaje o obci a její nastavení',
          'akce.csv                   — všechny zveřejněné akce obce, i zrušené',
          'prihlasky.csv              — přihlášky na ně, včetně docházky a omluv',
          'hodnoceni-akci.csv         — hodnocení akcí od účastníků, bez jmen',
          'organizace.csv             — spolky a organizace v obci',
          'role.csv                   — kdo v obci spravuje nebo pořádá akce',
          'zadosti-organizatoru.csv   — žádosti o oprávnění a jejich vyřízení',
          'dobrovolnici-nabidky.csv   — pozvánky dobrovolníkům a nabídky pomoci',
          'dobrovolnici-hodnoceni.csv — hodnocení dobrovolníků po akcích',
          'zpravy-obyvatelum.csv      — zprávy, které obec poslala obyvatelům',
          'statistiky.csv             — souhrn po měsících',
          'fotky.csv, složka fotky    — fotky akcí a organizací',
          '',
          'Soubory jsou v UTF-8 a otevřou se v Excelu i v LibreOffice.',
          'E-maily a telefony obsažené nejsou — patří k účtům lidí, ne k údajům obce.',
        ].join('\r\n'),
        'utf-8',
      ),
    },
  ]
  return { body: zipFiles(files, now), municipalityName: municipality.name }
}
