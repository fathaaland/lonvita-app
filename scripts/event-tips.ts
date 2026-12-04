/**
 * "Novinky a tipy na akce" (src/lib/notifications/event-tips.ts) by hand, instead of waiting for
 * Thursday 9:00.
 *
 *   pnpm tsx scripts/event-tips.ts          a dry run: who would get which events — nothing sent
 *   pnpm tsx scripts/event-tips.ts --send   queues the run now; the worker sends it (heavy queue)
 *
 * Same rules as the weekly run: one e-mail per person per 14 days and per week, so --send twice
 * doesn't send twice. Uses DATABASE_URI and REDIS_URL of the .env it runs with.
 */
import 'dotenv/config'

import { getPayload } from 'payload'

import config from '../src/payload.config'
import { sendEventTipsDigest } from '../src/lib/notifications/event-tips'
import { enqueueEventTipsDigest } from '../src/lib/queue/queues'

if (process.argv.includes('--send')) {
  const job = await enqueueEventTipsDigest()
  console.log(`Zařazeno do fronty (job ${job.id}). Rozešle to worker — nezapomeň, že musí běžet s touhle verzí.`)
  process.exit(0)
}

const payload = await getPayload({ config })
const { planned, ...counts } = await sendEventTipsDigest(payload, new Date(), { dryRun: true })

for (const tip of planned) {
  console.log(`\n${tip.to} (${tip.obec})\n  Předmět: ${tip.subject}`)
  for (const title of tip.events) console.log(`  - ${title}`)
}
console.log(
  `\nZkouška nanečisto, nic se neodeslalo. Na řadě: ${counts.candidates}, e-mailů by šlo: ${counts.emails}, ` +
    `bez akcí v obci: ${counts.nothingToSend}, obec jen pro čtení: ${counts.obecInactive}.` +
    `\nOdeslat: pnpm tsx scripts/event-tips.ts --send`,
)
process.exit(0)
