"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Heart, History } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { getActiveRegistrationCountsByEvent, getMyFavoritesWithEvents } from "@/integrations/payload/queries";
import { queryKeys } from "@/lib/query/keys";
import { isPast } from "@/lib/date";
import { RequireAuth } from "@/components/RequireAuth";
import { EventCard, type EventCardData } from "@/components/EventCard";
import { EmptyState } from "@/components/EmptyState";
import { Loading } from "@/components/Loading";
import { PageHero, HeroStat } from "@/components/PageHero";
import { Button } from "@/components/ui/button";

type Saved = { event: EventCardData; endsAt: string };

/** Oblíbené — the events the person saved with the heart, soonest first; the ones already over
 * below, faded, until they take the heart off. */
function FavoritesContent() {
  const { user } = useAuth();
  const userId = user ? String(user.id) : "";

  const { data, isPending } = useQuery({
    queryKey: queryKeys.favorites.list(userId),
    enabled: !!userId,
    queryFn: async (): Promise<Saved[]> => {
      const rows = await getMyFavoritesWithEvents();
      const counts = await getActiveRegistrationCountsByEvent(rows.map((r) => r.events.id)).catch(
        () => new Map<string, number>(),
      );
      return rows.map(({ events: e }) => ({
        endsAt: e.end_date_time ?? e.date_time,
        event: {
          id: e.id,
          title: e.title,
          date_time: e.date_time,
          location_text: e.location_text,
          capacity: e.capacity,
          image_url: e.image_url,
          image_srcset: e.image_srcset,
          image_position: e.image_position,
          is_paid: e.is_paid,
          price_cents: e.price_cents,
          is_volunteering: e.is_volunteering,
          categories: e.categories,
          organization: e.organization,
          co_organizations: e.co_organizations,
          registrations_count: counts.get(e.id) ?? 0,
        },
      }));
    },
  });

  const saved = data ?? [];
  const byDate = (a: Saved, b: Saved) => new Date(a.event.date_time).getTime() - new Date(b.event.date_time).getTime();
  const upcoming = saved.filter((s) => !isPast(s.endsAt)).sort(byDate);
  const past = saved.filter((s) => isPast(s.endsAt)).sort((a, b) => byDate(b, a));

  return (
    <div className="animate-fade-in pb-8">
      <PageHero
        title="Oblíbené"
        accent="akce"
        subtitle="Akce, které jste si uložili srdíčkem. Vidíte je jen vy."
        right={
          <Button asChild variant="outline" className="h-11 rounded-full bg-card">
            <Link href="/">Najít další akce</Link>
          </Button>
        }
      >
        {!isPending && saved.length > 0 && (
          <div className="grid grid-cols-2 gap-3 sm:max-w-md">
            <HeroStat value={upcoming.length} label="Nadcházející" icon={<Heart className="h-5 w-5" />} />
            <HeroStat value={past.length} label="Proběhlé" icon={<History className="h-5 w-5" />} />
          </div>
        )}
      </PageHero>

      {isPending ? (
        <Loading />
      ) : saved.length === 0 ? (
        <EmptyState
          icon={Heart}
          title="Zatím nic uloženého"
          description="Na kartě akce klepněte na srdíčko — akce se objeví tady, abyste ji snadno našli."
          action={
            <Button asChild className="h-12 rounded-full px-6">
              <Link href="/">Procházet akce</Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-8 px-4 pt-6 sm:px-0">
          {upcoming.length > 0 && (
            <section aria-labelledby="oblibene-nadchazejici">
              <h2 id="oblibene-nadchazejici" className="mb-3 text-xl font-bold">
                Nadcházející <span className="text-base font-semibold text-muted-foreground tabular-nums">({upcoming.length})</span>
              </h2>
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {upcoming.map((s) => (
                  <EventCard key={s.event.id} event={s.event} />
                ))}
              </div>
            </section>
          )}
          {past.length > 0 && (
            <section aria-labelledby="oblibene-probehle">
              <h2 id="oblibene-probehle" className="mb-3 text-xl font-bold">
                Proběhlé <span className="text-base font-semibold text-muted-foreground tabular-nums">({past.length})</span>
              </h2>
              <div className="grid grid-cols-1 gap-5 opacity-80 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {past.map((s) => (
                  <EventCard key={s.event.id} event={s.event} ended />
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

export default function FavoritesPage() {
  return (
    <RequireAuth>
      <FavoritesContent />
    </RequireAuth>
  );
}
