import { composeEmail } from './layout'
import type { EmailEvent } from './event'
import { inBrackets } from './event'

/** F05 — someone stepped off co-organizing; the event goes on. */
export const coOrganizerLeftEmail = (who: string, event: EmailEvent, eventId: number | string) =>
  composeEmail(`${who} už nespolupořádá akci ${event.title}`, {
    preheader: 'Akce pokračuje beze změny.',
    footer: { kind: 'settings', obec: event.obec },
    blocks: [
      `${who} ukončil(a) spolupořádání akce ${event.title}${inBrackets(event.date)}. Akce pokračuje beze změny a přihlášky platí dál.`,
      { button: ['Zobrazit akci', `/akce/${eventId}`] },
    ],
  })
