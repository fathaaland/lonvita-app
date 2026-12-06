"use client";

import Link from "next/link";
import { Clock, HandHeart, Landmark, MapPin } from "lucide-react";
import { getCategoryIcon } from "@/lib/icons";
import { relativeDay, formatEventTime, APP_TIME_ZONE, pragueStartOfDay, pragueYmd } from "@/lib/date";
import { formatCzk } from "@/lib/money";
import { isUnlimitedCapacity } from "@/lib/capacity";
import { isMunicipalityOrganization } from "@/lib/organizations";
import { cn } from "@/lib/utils";
import { FavoriteButton } from "@/components/FavoriteButton";

type CardOrganization = { id: string; name: string; type: string; avatar_url?: string | null };

export interface EventCardData {
  id: string;
  title: string;
  date_time: string;
  location_text: string;
  capacity: number;
  image_url: string | null;
  /** Downscaled copy + original (queries imageSrcSet) — a card loads the small one. */
  image_srcset?: string | null;
  /** The organizer's chosen framing of the photo in the 16:10 crop (percent); centred when absent. */
  image_position?: { x: number; y: number };
  registrations_count?: number;
  categories?: { id: string; name: string; icon: string; color: string }[];
  is_paid?: boolean;
  price_cents?: number | null;
  /** A volunteering activity (Events.isVolunteering). */
  is_volunteering?: boolean;
  /** Its creator's draft — not published yet (Events.isDraft). */
  is_draft?: boolean;
  /** Shown next to the location when events from several municipalities are listed together. */
  municipality_name?: string;
  /** Who runs it — the pořadatel's organization (the obec's own one for the obec's events). */
  organization?: CardOrganization | null;
  co_organizations?: CardOrganization[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** "Zítra, 18:00" while it's close; the weekday once the date stub alone says which day. */
function whenLabel(iso: string): string {
  const date = new Date(iso);
  // Calendar days in Prague, as relativeDay counts them.
  const days = Math.round((pragueStartOfDay(date).getTime() - pragueStartOfDay(new Date()).getTime()) / DAY_MS);
  const day =
    days >= 0 && days <= 6
      ? relativeDay(iso)
      : date.toLocaleDateString("cs-CZ", { timeZone: APP_TIME_ZONE, weekday: "long" }).replace(/^./, (c) => c.toUpperCase());
  return `${day}, ${formatEventTime(iso)}`;
}

function freePlacesLabel(free: number): string {
  if (free === 1) return "1 volné místo";
  if (free >= 2 && free <= 4) return `${free} volná místa`;
  return `${free} volných míst`;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((w) => /\p{L}/u.test(w[0] ?? ""))
    .slice(0, 2)
    .map((w) => w[0]!.toLocaleUpperCase("cs"))
    .join("") || "?";

/** The organization's mark — its own photo/logo if it set one, otherwise the obec's town hall or
 * everyone else's initials. Sized by `className`. */
export function OrganizationMark({
  organization,
  className,
}: {
  organization: { name: string; type: string; avatar_url?: string | null };
  className?: string;
}) {
  const obec = isMunicipalityOrganization(organization);
  if (organization.avatar_url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a tiny square crop from the media bucket
      <img
        src={organization.avatar_url}
        alt=""
        aria-hidden
        className={cn("h-7 w-7 shrink-0 rounded-full object-cover bg-brand-sand-pale ring-2 ring-card", className)}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "h-7 w-7 shrink-0 rounded-full ring-2 ring-card flex items-center justify-center text-3xs font-bold",
        obec ? "bg-primary text-primary-foreground" : "bg-brand-sand-pale text-foreground",
        className,
      )}
    >
      {obec ? <Landmark className="h-[50%] w-[50%]" /> : initials(organization.name)}
    </span>
  );
}

/** "Hospoda U Lípy" + "spolupořádá obec Nové Veselí" — who's behind the event, at a glance. */
function Organizers({ organization, coOrganizations }: { organization?: CardOrganization | null; coOrganizations: CardOrganization[] }) {
  const all = [...(organization ? [organization] : []), ...coOrganizations];
  if (all.length === 0) return null;
  const [lead, ...rest] = all;
  const shown = rest.slice(0, 1).map((o) => o.name);
  const more = rest.length - shown.length;

  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <div className="flex -space-x-2 shrink-0">
        {all.slice(0, 3).map((o) => (
          <OrganizationMark key={o.id} organization={o} />
        ))}
      </div>
      <div className="min-w-0 leading-tight">
        <p className="text-sm font-semibold text-foreground truncate">{lead.name}</p>
        <p className="text-xs text-muted-foreground truncate">
          {rest.length === 0 ? (
            "Pořadatel"
          ) : (
            <>
              {rest.length > 1 ? "spolupořádají" : "spolupořádá"} {shown.join(", ")}
              {more > 0 && ` a ${more} další`}
            </>
          )}
        </p>
      </div>
    </div>
  );
}

/** How full the event is — a thin bar under the price: purple while there's room, amber from 80 %,
 * red when it's full. The words next to it carry the same news for anyone who can't tell colours. */
function CapacityBar({ taken, capacity }: { taken: number; capacity: number }) {
  const ratio = capacity > 0 ? Math.min(1, taken / capacity) : 0;
  return (
    <div
      className="h-1.5 w-full overflow-hidden rounded-full bg-muted high-contrast:border high-contrast:border-foreground"
      aria-hidden
    >
      <div
        className={cn(
          "h-full rounded-full motion-safe:transition-[width] motion-safe:duration-700",
          ratio >= 1 ? "bg-destructive" : ratio >= 0.8 ? "bg-warning" : "bg-primary",
        )}
        style={{ width: `${Math.max(ratio * 100, taken > 0 ? 4 : 0)}%` }}
      />
    </div>
  );
}

/** `ended` — over already (Moje akce › Proběhlé): free places mean nothing any more. The heart
 * (Oblíbené) sits beside the link, over the photo — a button can't live inside a link. */
export function EventCard({
  event,
  className,
  ended,
  preview,
}: {
  event: EventCardData;
  className?: string;
  ended?: boolean;
  /** The event form's live preview — not a link, no heart, nothing to click. */
  preview?: boolean;
}) {
  const primaryCategory = event.categories?.[0];
  const Icon = getCategoryIcon(primaryCategory?.icon);
  const taken = event.registrations_count ?? 0;
  const free = Math.max(0, event.capacity - taken);
  const unlimited = isUnlimitedCapacity(event.capacity);
  const priceLabel = event.is_paid ? (event.price_cents ? formatCzk(event.price_cents) : "Placená") : null;
  const imagePosition = event.image_position ?? { x: 50, y: 50 };
  const date = new Date(event.date_time);

  const Shell = preview ? "div" : Link;
  return (
    <article className={cn("group relative h-full", className)}>
      <Shell
        href={preview ? (undefined as unknown as string) : `/akce/${event.id}`}
        className={cn(
          "flex flex-col h-full bg-card rounded-3xl overflow-hidden border border-border shadow-card",
          "motion-safe:transition-[transform,box-shadow] motion-safe:duration-300 hover:shadow-elev motion-safe:hover:-translate-y-1",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          "high-contrast:border-2 high-contrast:border-foreground",
        )}
      >
        <div className="relative aspect-[16/10] overflow-hidden bg-muted">
          {event.image_url ? (
            <img
              src={event.image_url}
              srcSet={event.image_srcset ?? undefined}
              sizes="(min-width: 1280px) 25vw, (min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
              alt=""
              loading="lazy"
              decoding="async"
              width={512}
              height={320}
              className="w-full h-full object-cover motion-safe:transition-transform motion-safe:duration-500 group-hover:scale-[1.04]"
              style={{ objectPosition: `${imagePosition.x}% ${imagePosition.y}%` }}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-brand-purple-pale">
              <Icon className="h-14 w-14 text-accent-ink" />
            </div>
          )}
          {/* A tear-off calendar leaf — the date is what people scan a list of events by. */}
          <div className="absolute bottom-3 left-3 w-14 rounded-2xl bg-card text-center shadow-soft overflow-hidden high-contrast:border-2 high-contrast:border-foreground">
            <div className="bg-primary text-primary-foreground text-2xs font-bold uppercase tracking-wider py-0.5">
              {date.toLocaleDateString("cs-CZ", { timeZone: APP_TIME_ZONE, month: "short" }).replace(".", "")}
            </div>
            <div className="text-2xl font-extrabold leading-none tabular-nums py-1.5 text-card-foreground">{pragueYmd(date).day}</div>
          </div>
          {event.is_draft && (
            <span className="absolute top-3 left-3 rounded-full bg-card px-3 py-1 text-xs font-bold text-foreground shadow-sm">
              Koncept
            </span>
          )}
        </div>

        <div className="flex flex-1 flex-col p-4 sm:p-5 gap-2.5">
          {((event.categories && event.categories.length > 0) || event.is_volunteering) && (
            <div className="flex items-center gap-3 text-xs font-bold uppercase tracking-wide text-accent-ink min-w-0">
              {event.categories && event.categories.length > 0 && (
                <p className="flex items-center gap-1.5 min-w-0">
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{event.categories.map((c) => c.name).join(", ")}</span>
                </p>
              )}
              {event.is_volunteering && (
                <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-primary-soft px-2 py-0.5 normal-case tracking-normal text-accent-ink">
                  <HandHeart className="h-3.5 w-3.5" aria-hidden /> Dobrovolnictví
                </span>
              )}
            </div>
          )}
          <h3 className="text-lg font-bold leading-snug line-clamp-2 [text-wrap:balance] break-words">{event.title}</h3>

          <div className="space-y-1 text-sm text-muted-foreground">
            <p className="flex items-center gap-2">
              <Clock className="h-4 w-4 shrink-0" aria-hidden />
              <span className="truncate">{whenLabel(event.date_time)}</span>
            </p>
            <p className="flex items-center gap-2 min-w-0">
              <MapPin className="h-4 w-4 shrink-0" aria-hidden />
              <span className="truncate">
                {event.municipality_name && <span className="font-semibold text-foreground">{event.municipality_name}, </span>}
                {event.location_text}
              </span>
            </p>
          </div>

          <div className="pt-1">
            <Organizers organization={event.organization} coOrganizations={event.co_organizations ?? []} />
          </div>

          <div className="mt-auto space-y-2 pt-3 border-t border-brand-sand-pale">
            <div className="flex items-center justify-between gap-3">
              {priceLabel ? (
                <span className="text-sm font-bold text-foreground">{priceLabel}</span>
              ) : (
                <span className="text-sm font-bold text-success">Zdarma</span>
              )}
              {ended ? (
                <span className="text-xs font-semibold text-muted-foreground">Proběhlo</span>
              ) : (
                <span className={cn("text-xs font-semibold", free > 0 ? "text-muted-foreground" : "text-destructive")}>
                  {unlimited ? "Bez omezení kapacity" : free > 0 ? freePlacesLabel(free) : "Obsazeno"}
                </span>
              )}
            </div>
            {!ended && !unlimited && <CapacityBar taken={taken} capacity={event.capacity} />}
          </div>
        </div>
      </Shell>
      {!event.is_draft && !preview && (
        <FavoriteButton eventId={event.id} eventTitle={event.title} className="absolute right-3 top-3 z-10" />
      )}
    </article>
  );
}
