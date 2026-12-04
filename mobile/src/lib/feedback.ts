import { api } from '@/lib/api'
import { isUnlimitedCapacity } from '@/lib/event-constants'
import type { MyRegistration } from '@/types'

type RawRelation = number | { id: number } | null

const relationId = (value: RawRelation | undefined): string | null =>
  value == null ? null : String(typeof value === 'object' ? value.id : value)

/** Feedback already left for these registrations — what still deserves a "Ohodnotit" button. */
export async function loadMyFeedbackRegistrationIds(
  registrationIds: string[],
): Promise<Set<string>> {
  if (registrationIds.length === 0) return new Set()
  const params = new URLSearchParams({ depth: '0', limit: '500' })
  registrationIds.forEach((id, index) => params.append(`where[registration][in][${index}]`, id))
  const result = await api.get<{ docs: { registration: RawRelation }[] }>(
    `/event-feedback?${params.toString()}`,
  )
  return new Set(
    result.docs
      .map((row) => relationId(row.registration))
      .filter((id): id is string => Boolean(id)),
  )
}

export type EventFeedbackInput = {
  registrationId: string
  satisfactionRating: number
  feltWelcomeRating?: number | null
  metSomeoneNew?: boolean
  cameAlone?: boolean
  comment?: string
}

export async function submitEventFeedback(input: EventFeedbackInput): Promise<void> {
  await api.post('/event-feedback', {
    registration: Number(input.registrationId),
    satisfactionRating: input.satisfactionRating,
    feltWelcomeRating: input.feltWelcomeRating ?? undefined,
    metSomeoneNew: input.metSomeoneNew ?? false,
    cameAlone: input.cameAlone ?? false,
    comment: input.comment?.trim() || undefined,
  })
}

/** Who may rate their event (web `mayRateEvent`): attendance confirmed by the organizer, or — for
 * an event with unlimited capacity, which keeps no attendance — simply having stayed signed up
 * until it ended. */
export function mayRateEvent(
  registration: MyRegistration,
  now: number = Date.now(),
): boolean {
  const event = registration.events
  if (!event || registration.status !== 'approved') return false
  if (!isUnlimitedCapacity(event.capacity)) {
    return registration.attendance_status === 'attended'
  }
  const endsAt = new Date(event.end_date_time ?? event.date_time).getTime()
  return !Number.isNaN(endsAt) && endsAt < now
}
