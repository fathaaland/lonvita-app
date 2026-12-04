/** Mirrors `src/lib/phone.ts` on the server so a number the form accepts is one the API accepts. */
export function toE164(phone: string): string | null {
  const compact = phone.replace(/[^\d+]/g, '').replace(/^00/, '+')
  if (/^\+\d{9,15}$/.test(compact)) return compact
  if (/^\d{9}$/.test(compact)) return `+420${compact}`
  return null
}

export const isValidPhone = (phone: string): boolean => toE164(phone) !== null

export const INVALID_PHONE_MESSAGE =
  'Zadejte prosím platné telefonní číslo, např. 601 234 567 nebo +421 901 234 567.'
