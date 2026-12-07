/**
 * Pomocné čisté funkce pro analytiku admin dashboardu.
 * Vše počítáno na klientovi z dat omezených přes RLS na obec.
 */

import { isUnlimitedCapacity } from "@/lib/capacity";
import { relationId } from "@/lib/relations";
import { APP_TIME_ZONE, pragueStartOfDay, pragueWeekday, pragueYmd } from "@/lib/date";

export type Period = "7" | "30" | "90" | "all";

export interface EventRow {
  id: string;
  title: string;
  date_time: string;
  /** A multi-day event's end — it's over only then. */
  end_date_time?: string | null;
  capacity: number;
  status: string;
  category_ids: string[];
  organizer_id: string;
  created_at: string;
  is_paid?: boolean;
  price_cents?: number | null;
  is_volunteering?: boolean;
  /** Run with other organizers — deleting needs their consent, done from the event detail. */
  deletion_needs_consent?: boolean;
  /** Whose event it is — what its registrants hear on a cancel depends on the obec's services. */
  municipality_id?: string | null;
}

/** An event as Payload hands it out — over REST (the dashboards) or the Local API (the exports). */
export interface EventSource {
  id: number | string;
  title: string;
  dateTime: string;
  endDateTime?: string | null;
  capacity: number;
  status?: string | null;
  categories?: unknown[] | null;
  organizer?: unknown;
  municipality?: unknown;
  createdAt: string;
  isPaid?: boolean | null;
  priceCents?: number | null;
  isVolunteering?: boolean | null;
}

/** The one mapping onto EventRow — the obec's dashboard, the superadmin's comparison and the
 * exports all read events through it, so a downloaded file shows the numbers the page shows. */
export function toEventRow(e: EventSource): EventRow {
  return {
    id: String(e.id),
    title: e.title,
    date_time: e.dateTime,
    end_date_time: e.endDateTime ?? null,
    capacity: e.capacity,
    status: e.status ?? "active",
    category_ids: (e.categories ?? []).map(relationId).filter((v): v is string => Boolean(v)),
    organizer_id: relationId(e.organizer) ?? "",
    municipality_id: relationId(e.municipality),
    created_at: e.createdAt,
    is_paid: e.isPaid ?? undefined,
    price_cents: e.priceCents ?? null,
    is_volunteering: e.isVolunteering ?? undefined,
  };
}

export interface RegistrationRow {
  id: string;
  event_id: string;
  user_id: string;
  status: string;
  created_at: string;
  attendance_status?: "not_marked" | "attended" | "no_show" | "excused";
  /** A volunteer helps run the event — not one of its participants, and holds none of its places. */
  role?: "participant" | "volunteer";
}

export interface CategoryRow {
  id: string;
  name: string;
  icon: string;
  color: string;
}

export interface ProfileRow {
  id: string;
  /** The account the profile belongs to — what events (organizer_id) and registrations (user_id)
   * point at, so every lookup by person goes through this, not `id`. */
  user_id: string;
  full_name: string;
  created_at: string;
  date_of_birth?: string | null;
  /** A deleted (anonymized) account keeps only this in place of its date of birth. */
  over_50?: boolean;
}

export interface FeedbackRow {
  id: string;
  registration_id: string;
  satisfaction_rating: number;
  felt_welcome_rating: number | null;
}

/** Counted among the residents aged 50+ (Datavita) — by the date of birth, or for a deleted account
 * by what was kept of it. */
export function isAged50Plus(profile: Pick<ProfileRow, "date_of_birth" | "over_50">, on: Date): boolean {
  return profile.date_of_birth ? ageOn(profile.date_of_birth, on) >= 50 : Boolean(profile.over_50);
}

/** Age on a given date from an ISO date-of-birth string — shared by the Datavita calc and the report. */
export function ageOn(dobIso: string, on: Date): number {
  // A date of birth is a calendar date (stored at midnight UTC) — read as such; "on" is the day in Prague.
  const dob = new Date(dobIso);
  const today = pragueYmd(on);
  let age = today.year - dob.getUTCFullYear();
  const m = today.month - 1 - dob.getUTCMonth();
  if (m < 0 || (m === 0 && today.day < dob.getUTCDate())) age--;
  return age;
}

export function periodStart(period: Period): Date | null {
  if (period === "all") return null;
  const days = parseInt(period, 10);
  return pragueStartOfDay(new Date(), -days);
}

export function periodLabel(period: Period): string {
  return period === "all" ? "celé období" : `posledních ${period} dní`;
}

/** Approved participants — what an event's places are filled with. Volunteers are left out, the
 * same as Registrations' "full" status leaves them out. */
export function approvedParticipants(regs: RegistrationRow[]): RegistrationRow[] {
  return regs.filter((r) => r.status === "approved" && r.role !== "volunteer");
}

/** Whether the person was there: attendance marked "attended" — or, at an event without a capacity
 * limit (nobody marks attendance there, moje-akce counts it the same way), an approved place at one
 * that has already started. */
function wasThere(r: RegistrationRow, event: EventRow | undefined, now = Date.now()): boolean {
  if (r.attendance_status === "attended") return true;
  return (
    r.status === "approved" &&
    r.attendance_status !== "no_show" &&
    event !== undefined &&
    isUnlimitedCapacity(event.capacity) &&
    new Date(event.date_time).getTime() <= now
  );
}

/** Participants who took part (wasThere). Volunteers help run the event and aren't counted, the same
 * as approvedParticipants. */
export function tookPart(regs: RegistrationRow[], eventsById: Map<string, EventRow>): RegistrationRow[] {
  return approvedParticipants(regs).filter((r) => wasThere(r, eventsById.get(r.event_id)));
}

/** Whether naplněnost means anything for this event — an unlimited one (UNLIMITED_CAPACITY) is
 * never more than a sliver full, and counting it would drag every average towards zero. */
export function hasFillRate(e: EventRow): boolean {
  return Boolean(e.capacity) && !isUnlimitedCapacity(e.capacity);
}

/** The events that count — a cancelled one never took place: it isn't an activity of the obec, its
 * organizer wasn't active through it, and its emptied places aren't low naplněnost. */
export function heldEvents(events: EventRow[]): EventRow[] {
  return events.filter((e) => e.status !== "cancelled");
}

/** When the event is over — a multi-day one at its end, not its start. */
function endsAt(e: EventRow): number {
  return new Date(e.end_date_time ?? e.date_time).getTime();
}

/** Not over yet and not cancelled — a full event is upcoming as much as an open one. */
function isUpcoming(e: EventRow, now: number): boolean {
  return new Date(e.date_time).getTime() >= now && (e.status === "active" || e.status === "full");
}

/** Participants still waiting for the organizer — only on events not over yet: once one has ended,
 * nobody decides a pending registration any more (Registrations guardStatusChange), so it isn't
 * "waiting" for anything, and the data-retention job eventually removes it. */
export function awaitingDecision(regs: RegistrationRow[], events: EventRow[], now: number = Date.now()): RegistrationRow[] {
  const open = new Set(events.filter((e) => endsAt(e) >= now).map((e) => e.id));
  return regs.filter((r) => r.status === "pending" && r.role !== "volunteer" && open.has(r.event_id));
}

function inPeriod(iso: string, start: Date | null): boolean {
  if (!start) return true;
  return new Date(iso).getTime() >= start.getTime();
}

export function filterEvents(events: EventRow[], start: Date | null): EventRow[] {
  return events.filter((e) => inPeriod(e.date_time, start));
}

export function filterRegistrations(regs: RegistrationRow[], start: Date | null): RegistrationRow[] {
  return regs.filter((r) => inPeriod(r.created_at, start));
}

/* ===== KPI ===== */

export interface Kpis {
  eventsTotal: number;
  eventsUpcoming: number;
  eventsPast: number;
  approvedRegs: number;
  pendingRegs: number;
  activeUsers30d: number;
  newUsers30d: number;
  activeOrganizers: number;
  avgFillRate: number; // 0..1
  repeatParticipationRate: number; // 0..1 — % lidí s 2+ přihláškami
  avgEventsPerActive: number;
}

export function computeKpis(
  events: EventRow[],
  regs: RegistrationRow[],
  profiles: ProfileRow[],
  /** Every registration of the obec, for "aktivních lidí za 30 dní" — that card always means the last
   * 30 days, whatever period the rest of the overview shows. Defaults to `regs`. */
  allRegs: RegistrationRow[] = regs,
): Kpis {
  const now = Date.now();
  events = heldEvents(events);
  const heldIds = new Set(events.map((e) => e.id));
  regs = regs.filter((r) => heldIds.has(r.event_id));
  const eventsUpcoming = events.filter((e) => isUpcoming(e, now)).length;
  const eventsPast = events.filter((e) => endsAt(e) < now).length;

  const approved = approvedParticipants(regs);
  const pending = awaitingDecision(regs, events, now);

  const cutoff30 = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const activeUserIds = new Set(
    approvedParticipants(allRegs)
      .filter((r) => new Date(r.created_at).getTime() >= cutoff30)
      .map((r) => r.user_id),
  );
  const newUserIds = profiles.filter((p) => new Date(p.created_at).getTime() >= cutoff30);
  const activeOrganizers = new Set(events.map((e) => e.organizer_id)).size;

  // Fill rate per akce (bereme jen akce s omezenou kapacitou > 0)
  const fillRates: number[] = [];
  for (const e of events) {
    if (!hasFillRate(e)) continue;
    const count = approved.filter((r) => r.event_id === e.id).length;
    fillRates.push(Math.min(1, count / e.capacity));
  }
  const avgFillRate = fillRates.length ? fillRates.reduce((a, b) => a + b, 0) / fillRates.length : 0;

  // Opakovaná účast
  const userCounts = new Map<string, number>();
  for (const r of approved) userCounts.set(r.user_id, (userCounts.get(r.user_id) ?? 0) + 1);
  const totalActive = userCounts.size;
  const repeating = Array.from(userCounts.values()).filter((c) => c >= 2).length;
  const repeatParticipationRate = totalActive ? repeating / totalActive : 0;
  const avgEventsPerActive = totalActive
    ? Array.from(userCounts.values()).reduce((a, b) => a + b, 0) / totalActive
    : 0;

  return {
    eventsTotal: events.length,
    eventsUpcoming,
    eventsPast,
    approvedRegs: approved.length,
    pendingRegs: pending.length,
    activeUsers30d: activeUserIds.size,
    newUsers30d: newUserIds.length,
    activeOrganizers,
    avgFillRate,
    repeatParticipationRate,
    avgEventsPerActive,
  };
}

/* ===== Časové řady (po týdnech) ===== */

/** Monday 00:00 in Prague of the week `d` falls in. */
function startOfWeek(d: Date): Date {
  const day = pragueWeekday(d.toISOString()); // 0 ne ... 6 so
  return pragueStartOfDay(d, day === 0 ? -6 : 1 - day);
}

function fmtWeek(d: Date): string {
  const { month, day } = pragueYmd(d);
  return `${day}.${month}.`;
}

export interface WeekPoint {
  week: string;
  events: number;
  registrations: number;
}

export function weeklySeries(events: EventRow[], regs: RegistrationRow[], weeks = 12): WeekPoint[] {
  events = heldEvents(events);
  const today = startOfWeek(new Date());
  const out: WeekPoint[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    // Calendar weeks in Prague — a week across a DST switch is an hour shorter or longer.
    const wStart = pragueStartOfDay(today, -i * 7);
    const wEnd = pragueStartOfDay(today, -i * 7 + 7);
    const evs = events.filter((e) => {
      const t = new Date(e.date_time).getTime();
      return t >= wStart.getTime() && t < wEnd.getTime();
    }).length;
    const rs = approvedParticipants(regs).filter((r) => {
      const t = new Date(r.created_at).getTime();
      return t >= wStart.getTime() && t < wEnd.getTime();
    }).length;
    out.push({ week: fmtWeek(wStart), events: evs, registrations: rs });
  }
  return out;
}

/* ===== Datavita score =====
 * Kompozitní index vitality komunity 0-100, podle funkční spec dashboardu obce (sekce 6):
 *
 *   D1 (participace) = 0,5 × Míra_zapojení + 0,5 × Retence
 *   D2 (organizace)  = 0,5 × Organizátoři_index + 0,5 × Podíl_dobrovolníků
 *   Datavita_jádro   = 0,5 × D1 + 0,5 × D2
 *
 * Bezpečnostní práh: < 30 aktivních účastníků NEBO < 5 akcí v okně → score = null
 * ("nedostatek dat"), přesně podle spec §6.7.
 *
 * Dvě záměrné odchylky od plné spec, dokud pro ně nemáme datový podklad:
 *  - Míra_zapojení dělí aktivní účastníky počtem REGISTROVANÝCH profilů 50+, ne skutečnou
 *    populací obce 50+ (tu obec zatím nikam nezadává) — fáze 1 aproximace, stejně jako
 *    v src/lib/report.ts.
 *  - Organizátoři_index normalizuje syrový počet organizátorů (ne na 1000 obyvatel 50+,
 *    tu populaci nemáme) proti vlastnímu klouzavému ročnímu průměru — self-referenční,
 *    jak spec pro fázi 1 povoluje.
 *  - Equity modifikátor (D3/D4a/D4b, ±10 bodů) NENÍ implementovaný — D3 (geografické
 *    pokrytí) potřebuje rozdělení obce na části a jejich vazbu na akce, které aplikace zatím nemá.
 *    Score je tedy jen Datavita_jádro, bez equity úpravy.
 */

export const DATAVITA_MIN_PARTICIPANTS = 30;
export const DATAVITA_MIN_EVENTS = 5;


function activeParticipantIds(events: EventRow[], regs: RegistrationRow[], ws: number, we: number): Set<string> {
  const windowEvents = new Map(
    events
      .filter((e) => {
        const t = new Date(e.date_time).getTime();
        return t >= ws && t < we;
      })
      .map((e) => [e.id, e]),
  );
  // Volunteers included — they're what D2's volunteering share is made of.
  return new Set(
    regs
      .filter((r) => windowEvents.has(r.event_id) && wasThere(r, windowEvents.get(r.event_id)))
      .map((r) => r.user_id),
  );
}

/** Trailing self-referential baseline for Organizátoři_index — average organizer count over
 * windows of the same length as `windowLengthMs`, looking back up to a year before `windowStart`. */
function trailingOrganizerReference(events: EventRow[], windowStart: number, windowLengthMs: number): number {
  const lookbackMs = 365 * 24 * 60 * 60 * 1000;
  const counts: number[] = [];
  let cursor = windowStart;
  const earliest = windowStart - lookbackMs;
  while (cursor - windowLengthMs >= earliest) {
    cursor -= windowLengthMs;
    const orgIds = new Set(
      events
        .filter((e) => {
          const t = new Date(e.date_time).getTime();
          return t >= cursor && t < cursor + windowLengthMs;
        })
        .map((e) => e.organizer_id),
    );
    counts.push(orgIds.size);
  }
  return counts.length ? counts.reduce((a, b) => a + b, 0) / counts.length : 0;
}

export interface DatavitaWindowResult {
  score: number | null; // null = "nedostatek dat" (§6.7)
  participation: number; // D1, 0..100
  organization: number; // D2, 0..100
  engagementRate: number; // 0..1
  retentionRate: number; // 0..1
  organizerIndex: number; // 0..100
  volunteerShare: number; // 0..1
  activeParticipants: number;
  eventsCount: number;
}

export function computeDatavitaWindow(
  events: EventRow[],
  regs: RegistrationRow[],
  profiles50Plus: Set<string>,
  windowStart: number,
  windowEnd: number,
  prevParticipants: Set<string>,
): DatavitaWindowResult {
  events = heldEvents(events);
  const wEvents = events.filter((e) => {
    const t = new Date(e.date_time).getTime();
    return t >= windowStart && t < windowEnd;
  });
  const participants = activeParticipantIds(events, regs, windowStart, windowEnd);

  // Míra_zapojení: the obec's residents aged 50+ who took part, out of all of them. `profiles50Plus`
  // holds user ids — the same ids the registrations carry.
  const participants50 = Array.from(participants).filter((uid) => profiles50Plus.has(uid)).length;
  const engagementRate = profiles50Plus.size ? Math.min(1, participants50 / profiles50Plus.size) : 0;

  const returning = Array.from(prevParticipants).filter((uid) => participants.has(uid)).length;
  const retentionRate = prevParticipants.size ? returning / prevParticipants.size : 0;

  const orgIds = new Set(wEvents.map((e) => e.organizer_id));
  const reference = trailingOrganizerReference(events, windowStart, windowEnd - windowStart);
  const organizerIndex = reference > 0
    ? Math.min(100, (orgIds.size / reference) * 100)
    : orgIds.size > 0 ? 100 : 0;

  // Volunteering: taking part in a "Dobrovolnictví" event, or helping run any event as its volunteer.
  const volunteerEventIds = new Set(wEvents.filter((e) => e.is_volunteering).map((e) => e.id));
  const windowEventIds = new Set(wEvents.map((e) => e.id));
  const eventsById = new Map(wEvents.map((e) => [e.id, e]));
  const volunteerParticipants = new Set(
    regs
      .filter(
        (r) =>
          wasThere(r, eventsById.get(r.event_id)) &&
          (volunteerEventIds.has(r.event_id) || (r.role === "volunteer" && windowEventIds.has(r.event_id))),
      )
      .map((r) => r.user_id),
  );
  const volunteerShare = participants.size ? volunteerParticipants.size / participants.size : 0;

  const d1 = 0.5 * (engagementRate * 100) + 0.5 * (retentionRate * 100);
  const d2 = 0.5 * organizerIndex + 0.5 * (volunteerShare * 100);
  const core = 0.5 * d1 + 0.5 * d2;

  const insufficientData = participants.size < DATAVITA_MIN_PARTICIPANTS || wEvents.length < DATAVITA_MIN_EVENTS;

  return {
    score: insufficientData ? null : Math.round(core),
    participation: Math.round(d1),
    organization: Math.round(d2),
    engagementRate,
    retentionRate,
    organizerIndex,
    volunteerShare,
    activeParticipants: participants.size,
    eventsCount: wEvents.length,
  };
}

export interface DatavitaPoint {
  week: string;
  weekStart: string; // ISO
  score: number | null; // 0..100, null = nedostatek dat
  events: number;
  activeUsers: number;
  fillRate: number; // 0..1, kept for the "naplněnost" chart card
}

export function datavitaSeries(
  events: EventRow[],
  regs: RegistrationRow[],
  profiles: ProfileRow[],
  weeks = 26,
): DatavitaPoint[] {
  events = heldEvents(events);
  const today = startOfWeek(new Date());
  const now = new Date();
  const profiles50Plus = new Set(
    profiles.filter((p) => isAged50Plus(p, now)).map((p) => p.user_id),
  );
  const approved = approvedParticipants(regs);

  const out: DatavitaPoint[] = [];
  let prevParticipants = new Set<string>();

  for (let i = weeks - 1; i >= 0; i--) {
    const wStart = pragueStartOfDay(today, -i * 7);
    const ws = wStart.getTime();
    const we = pragueStartOfDay(today, -i * 7 + 7).getTime();

    const result = computeDatavitaWindow(events, regs, profiles50Plus, ws, we, prevParticipants);

    const wEvents = events.filter((e) => {
      const t = new Date(e.date_time).getTime();
      return t >= ws && t < we;
    });
    const fillRates: number[] = [];
    for (const e of wEvents) {
      if (!hasFillRate(e)) continue;
      const cnt = approved.filter((r) => r.event_id === e.id).length;
      fillRates.push(Math.min(1, cnt / e.capacity));
    }
    const fillRate = fillRates.length ? fillRates.reduce((a, b) => a + b, 0) / fillRates.length : 0;

    out.push({
      week: fmtWeek(wStart),
      weekStart: wStart.toISOString(),
      score: result.score,
      events: result.eventsCount,
      activeUsers: result.activeParticipants,
      fillRate,
    });

    prevParticipants = activeParticipantIds(events, regs, ws, we);
  }

  return out;
}

export function datavitaTrend(series: DatavitaPoint[]): { current: number | null; delta: number } {
  if (series.length === 0) return { current: null, delta: 0 };
  const current = series[series.length - 1].score;
  const scored = (pts: DatavitaPoint[]) => pts.map((p) => p.score).filter((s): s is number => s !== null);
  const prevScores = scored(series.slice(-8, -4));
  const recentScores = scored(series.slice(-4));
  const prev = prevScores.length ? prevScores.reduce((a, b) => a + b, 0) / prevScores.length : current;
  const recent = recentScores.length ? recentScores.reduce((a, b) => a + b, 0) / recentScores.length : current;
  if (prev === null || recent === null) return { current, delta: 0 };
  return { current, delta: Math.round(recent - prev) };
}

/* ===== Kategorie ===== */

export interface CategoryStat {
  id: string;
  name: string;
  color: string;
  icon: string;
  events: number;
  approved: number;
  capacity: number;
  fillRate: number;
}

export function byCategory(
  events: EventRow[],
  regs: RegistrationRow[],
  categories: CategoryRow[],
): CategoryStat[] {
  const approved = approvedParticipants(regs);
  events = heldEvents(events);
  return categories
    .map((c) => {
      const evs = events.filter((e) => e.category_ids.includes(c.id));
      const evIds = new Set(evs.map((e) => e.id));
      // Naplněnost only over the events that have a limit; `approved` still counts everyone.
      const limited = new Set(evs.filter(hasFillRate).map((e) => e.id));
      const cap = evs.filter(hasFillRate).reduce((s, e) => s + e.capacity, 0);
      const appr = approved.filter((r) => evIds.has(r.event_id)).length;
      const apprLimited = approved.filter((r) => limited.has(r.event_id)).length;
      return {
        id: c.id,
        name: c.name,
        color: c.color,
        icon: c.icon,
        events: evs.length,
        approved: appr,
        capacity: cap,
        fillRate: cap ? Math.min(1, apprLimited / cap) : 0,
      };
    })
    .filter((c) => c.events > 0)
    .sort((a, b) => b.events - a.events);
}

/* ===== Den v týdnu ===== */

const DAY_LABELS = ["Po", "Út", "St", "Čt", "Pá", "So", "Ne"];

export function byDayOfWeek(events: EventRow[]): { day: string; events: number }[] {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const e of heldEvents(events)) {
    const d = pragueWeekday(e.date_time); // 0 ne ... 6 so
    const idx = d === 0 ? 6 : d - 1;
    counts[idx]++;
  }
  return DAY_LABELS.map((day, i) => ({ day, events: counts[i] }));
}

/* ===== Top pořadatelé ===== */

export interface OrganizerStat {
  id: string;
  name: string;
  events: number;
  approved: number;
}

export function topOrganizers(
  events: EventRow[],
  regs: RegistrationRow[],
  profiles: ProfileRow[],
  limit = 5,
): OrganizerStat[] {
  const approved = approvedParticipants(regs);
  const map = new Map<string, OrganizerStat>();
  const nameMap = new Map(profiles.map((p) => [p.user_id, p.full_name]));
  for (const e of heldEvents(events)) {
    const cur = map.get(e.organizer_id) ?? {
      id: e.organizer_id,
      name: nameMap.get(e.organizer_id) ?? "Neznámý",
      events: 0,
      approved: 0,
    };
    cur.events += 1;
    cur.approved += approved.filter((r) => r.event_id === e.id).length;
    map.set(e.organizer_id, cur);
  }
  return Array.from(map.values())
    .sort((a, b) => b.approved - a.approved || b.events - a.events)
    .slice(0, limit);
}

/* ===== Top akce ===== */

export interface EventStat {
  id: string;
  title: string;
  date_time: string;
  capacity: number;
  approved: number;
  fillRate: number;
}

export function topEvents(events: EventRow[], regs: RegistrationRow[], limit = 5): EventStat[] {
  const approved = approvedParticipants(regs);
  return heldEvents(events)
    .map((e) => {
      const a = approved.filter((r) => r.event_id === e.id).length;
      return {
        id: e.id,
        title: e.title,
        date_time: e.date_time,
        capacity: e.capacity,
        approved: a,
        fillRate: hasFillRate(e) ? Math.min(1, a / e.capacity) : 0,
      };
    })
    .sort((a, b) => b.approved - a.approved)
    .slice(0, limit);
}

/* ===== Stav přihlášek ===== */

/** A registration cancelled by its holder (or set aside when they joined the event's team) isn't a
 * "Zamítnuto" — and since every sign-up after cancelling is a row of its own, counting them would
 * turn one person changing their mind five times into five refusals. Pending ones count only while
 * someone can still decide them (awaitingDecision). `events` — every event the registrations belong to. */
export function regStatusBreakdown(regs: RegistrationRow[], events: EventRow[]) {
  const participants = regs.filter((r) => r.role !== "volunteer");
  return {
    approved: participants.filter((r) => r.status === "approved").length,
    pending: awaitingDecision(participants, events).length,
    rejected: participants.filter((r) => r.status === "rejected").length,
  };
}

/* ===== Docházka ===== */

export function attendanceBreakdown(regs: RegistrationRow[]) {
  const marked = regs.filter((r) => r.status === "approved" && r.attendance_status && r.attendance_status !== "not_marked");
  const out = { attended: 0, no_show: 0, excused: 0 };
  for (const r of marked) {
    if (r.attendance_status === "attended") out.attended++;
    else if (r.attendance_status === "no_show") out.no_show++;
    else if (r.attendance_status === "excused") out.excused++;
  }
  return { ...out, total: marked.length };
}

/* ===== Hodnocení (EventFeedback) ===== */

export function averageRatings(feedback: FeedbackRow[]) {
  if (feedback.length === 0) return { avgSatisfaction: null, avgFeltWelcome: null, count: 0 };
  const avgSatisfaction = feedback.reduce((s, f) => s + f.satisfaction_rating, 0) / feedback.length;
  const welcomeRatings = feedback.filter((f): f is FeedbackRow & { felt_welcome_rating: number } => f.felt_welcome_rating !== null);
  const avgFeltWelcome = welcomeRatings.length
    ? welcomeRatings.reduce((s, f) => s + f.felt_welcome_rating, 0) / welcomeRatings.length
    : null;
  return { avgSatisfaction, avgFeltWelcome, count: feedback.length };
}

/* ===== Naplněnost ===== */

export function fillBuckets(events: EventRow[], regs: RegistrationRow[]) {
  const approved = approvedParticipants(regs);
  let full = 0, ok = 0, low = 0;
  for (const e of heldEvents(events)) {
    if (!hasFillRate(e)) continue;
    const a = approved.filter((r) => r.event_id === e.id).length;
    const ratio = a / e.capacity;
    if (ratio >= 0.85) full++;
    else if (ratio >= 0.4) ok++;
    else low++;
  }
  return { full, ok, low };
}

/* ===== CSV export ===== */

export function buildEventsCsv(
  events: EventRow[],
  regs: RegistrationRow[],
  categories: CategoryRow[],
  profiles: Pick<ProfileRow, "user_id" | "full_name">[],
): string {
  const cats = new Map(categories.map((c) => [c.id, c.name]));
  const profs = new Map(profiles.map((p) => [p.user_id, p.full_name]));
  const approved = approvedParticipants(regs);
  const pending = awaitingDecision(regs, events);
  const header = ["Název", "Datum", "Kategorie", "Pořadatel", "Kapacita", "Schváleno", "Čeká", "Naplněnost %", "Stav"];
  const rows = events.map((e) => {
    const a = approved.filter((r) => r.event_id === e.id).length;
    const p = pending.filter((r) => r.event_id === e.id).length;
    const fill = hasFillRate(e) ? Math.round((a / e.capacity) * 100) : 0;
    return [
      e.title,
      new Date(e.date_time).toLocaleString("cs-CZ", { timeZone: APP_TIME_ZONE }),
      e.category_ids.map((id) => cats.get(id)).filter(Boolean).join(", "),
      profs.get(e.organizer_id) ?? "",
      isUnlimitedCapacity(e.capacity) ? "neomezená" : String(e.capacity),
      String(a),
      String(p),
      String(fill),
      e.status,
    ];
  });
  // A cell starting with = + - @ (or a tab/CR) is a formula to Excel — an organizer's event title
  // like `=HYPERLINK(…)` would run in the obec admin's spreadsheet. A leading apostrophe keeps it text.
  const neutralize = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
  const escape = (v: string) => `"${neutralize(v).replace(/"/g, '""')}"`;
  return [header, ...rows].map((r) => r.map(escape).join(",")).join("\n");
}


