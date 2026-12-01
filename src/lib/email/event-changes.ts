import { NOTIFIABLE_EDIT_FIELDS, comparable } from '@/collections/shared/eventNotifications'

import { emailDateTime } from './event'

const parsed = (value: string): unknown => {
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

/** A snapshot's comparable value as a reader sees it — null where it can't be said. */
function shown(field: string, value: string | undefined): string | null {
  if (!value || value === 'null') return null
  if (field === 'dateTime' || field === 'endDateTime') {
    const time = Number(value)
    return Number.isFinite(time) ? emailDateTime(new Date(time).toISOString()) : null
  }
  if (field === 'title' || field === 'locationText' || field === 'capacity') return String(parsed(value))
  return null
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** The templates' "Pole: původně → nově", one line per changed field the reader sees; a field whose
 * values say nothing in a line (the description, the categories…) is only named. */
export function summarizeEventChanges(
  before: Record<string, string>,
  event: Record<string, unknown>,
  changedFields: string[],
): string[] {
  const lines = changedFields.map((field) => {
    const label = capitalized(NOTIFIABLE_EDIT_FIELDS[field])
    const was = shown(field, before[field])
    const is = shown(field, comparable(field, event[field]))
    return was && is ? `${label}: ${was} → ${is}` : `${label}: upraveno`
  })
  return [...new Set(lines)]
}
