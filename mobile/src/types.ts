/** Shapes the mobile app reads from the existing REST API. The web client maps Payload's camelCase
 * fields to snake_case; the app talks to the same endpoints, so these are the wire shapes. */

export type SessionUser = {
  id: string
  email: string
  role: 'admin' | 'user' | string
}

export type OrganizationRef = {
  id: string
  name: string
  type: string
  logo_url?: string | null
  owner_id?: string | null
  municipality_id?: string | null
}

export type EventRow = {
  id: string
  title: string
  description?: string | null
  date_time: string
  end_date_time: string | null
  location_text: string
  lat: number | null
  lng: number | null
  accessibility_tags: string[]
  capacity: number
  registration_approval_mode: 'auto' | 'manual'
  image_url: string | null
  image_position: { x: number; y: number }
  category_ids: string[]
  municipality_id?: string
  status?: 'active' | 'full' | 'finished' | 'cancelled'
  is_draft?: boolean
  is_paid?: boolean
  price_cents?: number | null
  is_volunteering?: boolean
  creator_for_viewer: boolean
  organizer_id?: string
  co_organizer_ids: string[]
  deletion_needs_consent: boolean
  volunteering_locked: boolean
  organization: OrganizationRef | null
  co_organizations: OrganizationRef[]
}

export type RegistrationRow = {
  id: string
  event_id: string
  user_id: string
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  role: 'participant' | 'volunteer'
}

export type MyRegistration = {
  id: string
  status: RegistrationRow['status']
  attendance_status: 'not_marked' | 'attended' | 'no_show' | 'excused'
  role: RegistrationRow['role']
  events: EventRow | null
}

export type NotificationRow = {
  id: string
  title: string
  message: string
  link: string | null
  read: boolean
  created_at: string
}

export type Gender = 'zena' | 'muz' | 'jine' | 'neuvedeno'

export type ProfileRow = {
  id: string
  full_name: string
  avatar_url: string | null
  phone: string | null
  municipality_id: string | null
  onboarding_completed: boolean
  date_of_birth: string | null
  gender: Gender | null
  interests: string[]
  is_volunteer: boolean
  notify_email: boolean
  email_muted: string[]
  notify_sms: boolean
}

/** A row from the public notification-category list (lib/notifications/categories on the web). */
export type NotificationCategory = {
  key: string
  label: string
  description: string
  locked: boolean
}

export type PasskeyRow = {
  id: string
  deviceLabel: string
  deviceType: string | null
  backedUp: boolean
  createdAt: string
  lastUsedAt: string | null
}

export type MunicipalityRow = {
  id: string
  name: string
}

export type CategoryRow = {
  id: string
  name: string
  icon: string
  color: string
}

/** Payload's list envelope, with only the parts the app uses. */
export type Paginated<T> = {
  docs: T[]
  totalDocs: number
  hasNextPage?: boolean
}
