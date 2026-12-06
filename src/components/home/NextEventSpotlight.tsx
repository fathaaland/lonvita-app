"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, MapPin } from "lucide-react";
import type { EventCardData } from "@/components/EventCard";
import { FavoriteButton } from "@/components/FavoriteButton";
import { formatEventDateTime } from "@/lib/date";
import { getCategoryIcon } from "@/lib/icons";
import { cn } from "@/lib/utils";

function useNow(intervalMs: number) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

const plural = (n: number, one: string, few: string, many: string) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many);

/** The soonest event, big — with how long until it starts, in whole minutes (a ticking second hand
 * only makes people nervous). The countdown is decoration: the date next to it is the information. */
export function NextEventSpotlight({ event, className }: { event: EventCardData; className?: string }) {
  const now = useNow(30_000);
  const Icon = getCategoryIcon(event.categories?.[0]?.icon);
  const left = now === null ? null : Math.max(0, new Date(event.date_time).getTime() - now);
  const days = left === null ? 0 : Math.floor(left / 86_400_000);
  const hours = left === null ? 0 : Math.floor((left % 86_400_000) / 3_600_000);
  const minutes = left === null ? 0 : Math.floor((left % 3_600_000) / 60_000);
  const parts = [
    { value: days, label: plural(days, "den", "dny", "dní") },
    { value: hours, label: plural(hours, "hodina", "hodiny", "hodin") },
    { value: minutes, label: "min" },
  ];

  return (
    <article
      className={cn(
        "group relative overflow-hidden rounded-3xl border border-border bg-card shadow-card",
        "high-contrast:border-2 high-contrast:border-foreground",
        className,
      )}
    >
      <Link
        href={`/akce/${event.id}`}
        className="grid h-full sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring rounded-3xl"
      >
        <div className="relative aspect-[16/10] sm:aspect-auto min-h-[10rem] overflow-hidden bg-brand-purple-pale">
          {event.image_url ? (
            <img
              src={event.image_url}
              srcSet={event.image_srcset ?? undefined}
              sizes="(min-width: 1024px) 25vw, (min-width: 640px) 45vw, 100vw"
              alt=""
              decoding="async"
              className="absolute inset-0 h-full w-full object-cover motion-safe:transition-transform motion-safe:duration-700 group-hover:scale-[1.04]"
              style={{ objectPosition: `${event.image_position?.x ?? 50}% ${event.image_position?.y ?? 50}%` }}
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center">
              <Icon className="h-16 w-16 text-accent-ink" aria-hidden />
            </div>
          )}
        </div>
        <div className="flex flex-col gap-3 p-5 sm:p-6">
          <p className="eyebrow">
            <span className="relative flex h-2 w-2" aria-hidden>
              <span className="absolute inline-flex h-full w-full rounded-full bg-primary opacity-60 motion-safe:animate-ping" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
            </span>
            Nejbližší akce
          </p>
          <h2 className="text-2xl font-extrabold leading-tight [text-wrap:balance] break-words pr-10">{event.title}</h2>
          <p className="text-sm font-semibold text-foreground first-letter:uppercase">{formatEventDateTime(event.date_time)}</p>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground min-w-0">
            <MapPin className="h-4 w-4 shrink-0" aria-hidden />
            <span className="truncate">{event.location_text}</span>
          </p>
          <div className="mt-auto flex items-end justify-between gap-3 pt-2">
            <dl className="flex gap-2" aria-label="Začíná za">
              {parts.map((p) => (
                <div key={p.label} className="min-w-[3.5rem] rounded-2xl bg-primary-soft px-2 py-2 text-center">
                  <dd className="text-2xl font-extrabold leading-none tabular-nums text-accent-ink">
                    {now === null ? "–" : p.value}
                  </dd>
                  <dt className="mt-1 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">{p.label}</dt>
                </div>
              ))}
            </dl>
            <span
              aria-hidden
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground motion-safe:transition-transform group-hover:translate-x-0.5"
            >
              <ArrowRight className="h-5 w-5" />
            </span>
          </div>
        </div>
      </Link>
      <FavoriteButton eventId={event.id} eventTitle={event.title} className="absolute right-3 top-3 z-10" />
    </article>
  );
}
