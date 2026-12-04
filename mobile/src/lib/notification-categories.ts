import type { NotificationCategory } from '@/types'

/** The participant-facing circles from `src/lib/notifications/categories.ts`. Locked circles are
 * always e-mailed and are not shown as switches; a circle added later is on for everyone. */
export const NOTIFICATION_CATEGORIES: NotificationCategory[] = [
  {
    key: 'event_changes',
    label: 'Zrušení a změny akcí',
    description: 'Akce, na kterou jste přihlášeni, se ruší nebo mění.',
    locked: true,
  },
  {
    key: 'organizer_message',
    label: 'Zprávy od pořadatele',
    description: 'Vzkaz pořadatele účastníkům akce.',
    locked: true,
  },
  {
    key: 'my_registrations',
    label: 'Moje přihlášky',
    description: 'Potvrzení a schválení přihlášky, připomínky před akcí, žádost o hodnocení.',
    locked: false,
  },
  {
    key: 'volunteering',
    label: 'Dobrovolnictví',
    description: 'Nabídky a pozvánky k pomoci na akcích, pozvánky do poolu dobrovolníků.',
    locked: false,
  },
  {
    key: 'my_events',
    label: 'Moje akce a spolupořadatelé',
    description: 'Nové přihlášky a odhlášky, změny týmu, spolupořadatelství.',
    locked: false,
  },
  {
    key: 'my_requests',
    label: 'Role, přístupy a moje žádosti',
    description: 'Vyřízení vaší žádosti o roli, přístup k dobrovolníkům nebo stížnosti.',
    locked: false,
  },
  {
    key: 'obec_requests',
    label: 'Žádosti k vyřízení (obec)',
    description: 'Žádosti, stížnosti a návrhy importu, které čekají na správce obce.',
    locked: false,
  },
  {
    key: 'obec_billing',
    label: 'Obec: licence, SMS a provoz',
    description: 'Stav licence a služeb obce, vyčerpané SMS, provozní upozornění.',
    locked: true,
  },
  {
    key: 'account',
    label: 'Účet a data',
    description: 'Export vašich dat a další upozornění k účtu.',
    locked: true,
  },
]

export const MUTABLE_NOTIFICATION_CATEGORIES = NOTIFICATION_CATEGORIES.filter(
  (category) => !category.locked,
)

export const LOCKED_NOTIFICATION_CATEGORIES = NOTIFICATION_CATEGORIES.filter(
  (category) => category.locked,
)

/** Which circles a person can tell apart, by what they are — a participant never sees the obec's. */
export function visibleNotificationCategories(roles: string[]): NotificationCategory[] {
  const organizer = roles.some((role) => ['organizer', 'municipality_admin', 'admin'].includes(role))
  const obecAdmin = roles.some((role) => ['municipality_admin', 'admin'].includes(role))
  return MUTABLE_NOTIFICATION_CATEGORIES.filter((category) => {
    if (category.key === 'my_events') return organizer || obecAdmin
    if (category.key === 'obec_requests') return obecAdmin
    return true
  })
}
