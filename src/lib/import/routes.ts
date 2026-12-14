import { NextResponse } from 'next/server'
import { APIError, type Payload } from 'payload'

import { logger, serializeError } from '@/lib/logger'
import { servicesHeld } from '@/lib/billing/status'
import { aiCreditOf } from '@/lib/billing/ai-credit'
import { readOperationalSwitches } from '@/lib/operational-switches'
import { consumeRateLimit } from '@/lib/security/rate-limit'

/** Shared by the /api/import routes. */

/** AI reads (pasted text, files, running a source by hand) per admin or organizer — each one costs
 * the obec's package. */
const AI_IMPORT_LIMIT = { max: 20, windowSeconds: 60 * 60 }

/** The same reads per obec and day, everyone of its admins and organizers together — only a
 * brake on abuse. Spending is limited by the obec's AI credit; sources are unlimited, so this has to
 * let an obec read all of them in one day. */
const AI_IMPORT_OBEC_DAILY_LIMIT = { max: 200, windowSeconds: 24 * 60 * 60 }

export async function aiImportRateLimited(
  userId: number | string,
  municipalityId: number | string,
): Promise<NextResponse | null> {
  const limit = await consumeRateLimit({
    namespace: 'import-ai',
    identifier: String(userId),
    ...AI_IMPORT_LIMIT,
  })
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Importů bylo za poslední hodinu moc — zkuste to prosím později.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfter) } },
    )
  }
  const perObec = await consumeRateLimit({
    namespace: 'import-ai-obec',
    identifier: String(municipalityId),
    ...AI_IMPORT_OBEC_DAILY_LIMIT,
  })
  if (perObec.allowed) return null
  return NextResponse.json(
    { error: 'Obec má na dnešek ruční importy vyčerpané — zkuste to prosím zítra.' },
    { status: 429, headers: { 'Retry-After': String(perObec.retryAfter) } },
  )
}

/** Pasted text and files are read by the AI alone — refused for an obec that doesn't pay for it. */
export async function aiImportNotSubscribed(payload: Payload, municipalityId: string): Promise<NextResponse | null> {
  const municipality = await payload.findByID({
    collection: 'municipalities',
    id: municipalityId,
    depth: 0,
    overrideAccess: true,
    select: { importAiEnabled: true, billingStatus: true },
  })
  if (servicesHeld(municipality.billingStatus)) {
    return NextResponse.json({ error: 'Služby obce jsou pozastavené.' }, { status: 403 })
  }
  if (!municipality.importAiEnabled) {
    return NextResponse.json({ error: 'Obec nemá objednaný import akcí pomocí AI.' }, { status: 403 })
  }
  // The year's AI credit used up (lib/billing/ai-credit) — told now rather than after the read.
  if ((await aiCreditOf(payload, Number(municipalityId), new Date())).remainingUsd <= 0) {
    return NextResponse.json(
      {
        error: 'Obec vyčerpala roční kredit na AI. Další kredit objedná admin obce v Nastavení → Služby a náklady.',
        code: 'credit_used_up',
      },
      { status: 403 },
    )
  }
  return null
}

/** A refusal from lib/import/approve or the Events hooks as the response it means; anything else 500. */
export function decisionErrorResponse(error: unknown, logEvent: string, context: Record<string, unknown>): NextResponse {
  if (error instanceof APIError && error.status < 500) {
    return NextResponse.json({ error: error.message }, { status: error.status })
  }
  // Payload's own validation (a required field) — its message is already readable.
  if (error instanceof Error && error.name === 'ValidationError') {
    return NextResponse.json({ error: error.message }, { status: 400 })
  }
  logger.error('Import decision failed', { event: logEvent, ...context, ...serializeError(error) })
  return NextResponse.json({ error: 'Akci se nepodařilo převzít.' }, { status: 500 })
}

/** The platform paused imports (globals/OperationalSwitches) — a rush, an AI provider incident. */
export async function importsPaused(payload: Payload): Promise<NextResponse | null> {
  if (!(await readOperationalSwitches(payload)).importsPaused) return null
  return NextResponse.json(
    { error: 'Import akcí je teď dočasně pozastavený. Zkuste to prosím později.' },
    { status: 503, headers: { 'Retry-After': '600' } },
  )
}
