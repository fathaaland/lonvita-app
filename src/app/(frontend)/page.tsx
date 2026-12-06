"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query/keys";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import {
  getEventCategories,
  getUpcomingEvents,
  getActiveRegistrationCountsByEvent,
  listMunicipalities,
  getRegionMunicipalityIds,
  MunicipalityRow,
} from "@/integrations/payload/queries";
import { useAuth } from "@/contexts/AuthContext";
import { EventCard, EventCardData } from "@/components/EventCard";
import { Loading } from "@/components/Loading";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MunicipalitiesMap } from "@/components/map/MunicipalitiesMapClient";
import { LonvitaIntro } from "@/components/LonvitaIntro";
import { Sparkles, MapPin, ChevronDown, Globe2 } from "lucide-react";
import { isToday, isThisWeek, isPast, pragueDateKey } from "@/lib/date";
import { BrandWave } from "@/components/LonvitaLogo";
import { NextEventSpotlight } from "@/components/home/NextEventSpotlight";
import { DayFilter } from "@/components/home/DayFilter";
import { getCategoryIcon } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

// Brief §2 "Nepřihlášený návštěvník má mít možnost prohlédnout si přehled akcí v obci" + brief
// §"uživatel není vázaný lokací... může se přepínat mezi městy" — which municipality's events
// you're BROWSING is independent of a signed-in user's home municipality (profile.municipality_id)
// and remembered for the session only; switching here never changes their actual home town.
// Keyed per account: a single shared key let the previous user's pick in the same browser tab
// leak into the next login (a Praha user landed on Brno's events).
const viewingKey = (userId: number | undefined) => `lonvita_viewing_municipality:${userId ?? "anon"}`;

/** "Events from every municipality" — the default for a "bez obce" user. */
const ALL = "all";

type Filter = "all" | "today" | "week";

interface Category { id: string; name: string; icon: string; color: string }

type HomeEvent = EventCardData & { municipality_id?: string };

const EMPTY_EVENTS: HomeEvent[] = [];
const EMPTY_CATEGORIES: Category[] = [];

const MAP_POINTS_CLASS = "w-full rounded-2xl overflow-hidden border border-border";

function IndexContent() {
  const { user, profile, loading: authLoading, isSuperAdmin, setViewingMunicipalityId } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // A platform superadmin has no community feed of their own — the /superadmin panel
  // is their entire dashboard, not a secondary section reached via the top nav.
  useEffect(() => {
    if (isSuperAdmin) router.replace("/superadmin");
  }, [isSuperAdmin, router]);

  // Onboarding gate for signed-in users only — a signed-out visitor never needed onboarding
  // to begin with (brief §2 read-only browsing). This replaces the redirect RequireAuth used
  // to do, now that the page itself is open to anonymous visitors.
  // `profile` is `null` both while it's still loading AND for a signed-in user with no Profile
  // row at all (e.g. a first Google sign-in) — by the time `authLoading` is false those two
  // are distinguishable, and a real "no profile yet" must still route to onboarding rather than
  // read as "nothing to gate", which used to let the dashboard render before onboarding did.
  const needsOnboarding = !!user && (!profile || !profile.onboarding_completed);
  useEffect(() => {
    if (authLoading) return;
    if (needsOnboarding) router.replace("/onboarding");
  }, [authLoading, needsOnboarding, router]);

  const [filter, setFilter] = useState<Filter>("all");
  // One day picked in the calendar (Prague "YYYY-MM-DD") — overrides the Dnes/Tento týden filter.
  const [day, setDay] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(searchParams.get("kategorie"));

  // Every municipality is fetched up front — the map needs all the pins anyway, and the
  // "Všechny obce" view uses the names for its cards.
  const [allMunicipalities, setAllMunicipalities] = useState<Pick<MunicipalityRow, "id" | "name" | "lat" | "lng">[]>([]);
  // A municipality id, ALL, or null (signed-out visitor who hasn't picked one yet).
  const [viewing, setViewing] = useState<string | null>(null);
  const [viewingReady, setViewingReady] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [municipalitiesLoaded, setMunicipalitiesLoaded] = useState(false);

  useEffect(() => {
    listMunicipalities()
      .then(setAllMunicipalities)
      .catch(() => setAllMunicipalities([]))
      .finally(() => setMunicipalitiesLoaded(true));
  }, []);

  // By default a signed-in user sees their own town's events ("bez obce" = every town); a pick
  // made in the switcher overrides that for the rest of the session.
  useEffect(() => {
    if (authLoading || !municipalitiesLoaded) return;
    let stored: string | null = null;
    try {
      stored = sessionStorage.getItem(viewingKey(user?.id));
    } catch {
      // sessionStorage unavailable (private mode etc.) — fall back to the default every visit.
    }
    // A remembered pick can outlive its municipality (e.g. after the database was reset) — it
    // would only 404 then, so fall back to the default instead.
    if (stored && stored !== ALL && !allMunicipalities.some((m) => m.id === stored)) stored = null;
    setViewing(stored ?? (user ? (profile?.municipality_id ?? ALL) : null));
    setViewingReady(true);
  }, [authLoading, municipalitiesLoaded, allMunicipalities, user?.id, profile?.municipality_id]);

  // Mirrors this page's own "browsing" pick into AuthContext, so nav chrome elsewhere (top/bottom
  // nav) can tell an admin/organizer apart from someone just looking at a different obec's feed —
  // e.g. an admin of Prague browsing Brno here must not see "Vytvořit" in the navbar while there.
  useEffect(() => {
    setViewingMunicipalityId(viewing);
  }, [viewing, setViewingMunicipalityId]);

  const switchMunicipality = (next: string) => {
    setViewing(next);
    try {
      sessionStorage.setItem(viewingKey(user?.id), next);
    } catch {
      // ignore — selection just won't persist across a reload
    }
    setSwitcherOpen(false);
  };

  const showAll = viewing === ALL;
  const municipalityNameById = useMemo(
    () => new Map(allMunicipalities.map((m) => [m.id, m.name])),
    [allMunicipalities],
  );
  const viewingName = showAll ? "Všechny obce" : (viewing && municipalityNameById.get(viewing)) || "Vaše obec";

  useEffect(() => {
    setCategoryId(searchParams.get("kategorie"));
  }, [searchParams]);

  // Landed here from the profile's "Smazat účet" (DeleteAccountButton) — say it worked, once.
  useEffect(() => {
    if (searchParams.get("ucet-smazan") !== "1") return;
    toast.success("Účet byl smazán. Děkujeme, že jste byli s námi.");
    const params = new URLSearchParams(searchParams.toString());
    params.delete("ucet-smazan");
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [searchParams, pathname, router]);

  const updateCategory = (next: string | null) => {
    setCategoryId(next);
    const params = new URLSearchParams(searchParams.toString());
    if (next) params.set("kategorie", next); else params.delete("kategorie");
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname);
  };

  // The feed (lib/query): shared with every other view of events, refetched after a change anywhere
  // (lib/query/invalidate) and when the tab comes back into view. Signed in, it's read past the CDN
  // (getUpcomingEvents `fresh`) — an event just taken over or edited shows at once.
  const feed = useQuery({
    queryKey: queryKeys.events.upcoming(viewing ?? "none"),
    enabled: viewingReady && !!viewing,
    queryFn: async () => {
      // A failed load shows the empty state rather than an unhandled rejection and a stuck spinner.
      const [cats, ev] = await Promise.all([
        getEventCategories().catch(() => [] as Category[]),
        // The obec and the rest of its mikroregion — their events show to each other's residents.
        (viewing === ALL
          ? getUpcomingEvents(null, { fresh: !!user })
          : getRegionMunicipalityIds(viewing!)
              .catch(() => [viewing!])
              .then((ids) => getUpcomingEvents(ids, { fresh: !!user }))
        ).catch(() => []),
      ]);
      const counts = await getActiveRegistrationCountsByEvent(ev.map((e) => e.id)).catch(() => new Map<string, number>());
      const catMap = new Map(cats.map((c) => [c.id, c]));
      const mapped: HomeEvent[] = ev
        .filter((e) => !isPast(e.date_time))
        .map((e) => ({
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
          municipality_id: e.municipality_id,
          registrations_count: counts.get(e.id) ?? 0,
          organization: e.organization,
          co_organizations: e.co_organizations,
          categories: e.category_ids.map((id) => catMap.get(id)).filter((c): c is Category => Boolean(c)),
        }));
      return { categories: cats, events: mapped };
    },
  });
  const events = feed.data?.events ?? EMPTY_EVENTS;
  const categories = feed.data?.categories ?? EMPTY_CATEGORIES;
  const loading = !viewingReady || (!!viewing && feed.isPending);

  const filtered = useMemo(() => {
    return events.filter((e) => {
      // Brief §2 "Jedna akce může mít víc kategorií zároveň" — matches if the event has this
      // category among possibly several, not just as its single category.
      if (categoryId && !(e.categories ?? []).some((c) => c.id === categoryId)) return false;
      if (day) return pragueDateKey(e.date_time) === day;
      if (filter === "today") return isToday(e.date_time);
      if (filter === "week") return isThisWeek(e.date_time);
      return true;
    });
  }, [events, filter, categoryId, day]);

  // How many upcoming events each category has — the number on its chip.
  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of events) for (const c of e.categories ?? []) counts.set(c.id, (counts.get(c.id) ?? 0) + 1);
    return counts;
  }, [events]);
  const eventDates = useMemo(() => events.map((e) => e.date_time), [events]);
  // The soonest event, shown big in the hero (events come sorted by date).
  const nextEvent = useMemo(
    () => [...events].sort((a, b) => new Date(a.date_time).getTime() - new Date(b.date_time).getTime())[0],
    [events],
  );

  const recommended = useMemo(() => {
    // Brief §7 "doporučené akce na základě druhu... ukládat u uživatele data o typu...
    // aktivity" — events matching a stored interest (from onboarding) sort first, then
    // everything else by how soon it is. Free capacity is still a hard filter either way.
    const interestIds = new Set(profile?.interests ?? []);
    return [...events]
      .filter((e) => (e.registrations_count ?? 0) < e.capacity)
      .sort((a, b) => {
        const aMatches = (a.categories ?? []).some((c) => interestIds.has(c.id));
        const bMatches = (b.categories ?? []).some((c) => interestIds.has(c.id));
        if (aMatches !== bMatches) return aMatches ? -1 : 1;
        return new Date(a.date_time).getTime() - new Date(b.date_time).getTime();
      })
      .slice(0, 3);
  }, [events, profile?.interests]);

  // Keep showing the loading state while a redirect to /onboarding is pending — router.replace()
  // resolves on the next tick, and without this the full home page content would render (and
  // briefly flash on screen) for one frame first.
  if (isSuperAdmin || authLoading || !viewingReady || needsOnboarding) return <Loading />;

  // In the "Všechny obce" view each card says which obec the event belongs to — and in an obec's
  // view, an event of a neighbour in its mikroregion.
  const toCard = (e: HomeEvent): EventCardData => ({
    ...e,
    municipality_name:
      e.municipality_id && (showAll || e.municipality_id !== viewing)
        ? municipalityNameById.get(e.municipality_id)
        : undefined,
  });

  const allMunicipalitiesButton = (
    <Button
      variant={showAll ? "default" : "outline"}
      onClick={() => switchMunicipality(ALL)}
      className="w-full h-12 gap-2"
    >
      <Globe2 className="h-4 w-4" /> Zobrazit akce ze všech obcí
    </Button>
  );

  const switcherDialog = (
    <Dialog open={switcherOpen} onOpenChange={setSwitcherOpen}>
      <DialogContent className="sm:max-w-3xl lg:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Vyberte obec</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground -mt-2">
          Obce, které používají Lonvitu. Vyberte, jejíž akce chcete procházet.
        </p>
        <MunicipalitiesMap
          points={allMunicipalities}
          selectedId={showAll ? null : viewing}
          onSelect={switchMunicipality}
          className={cn("h-[40dvh] min-h-[14rem] sm:h-[55vh] sm:min-h-[20rem]", MAP_POINTS_CLASS)}
        />
        {/* On a touchscreen the map's dots carry no visible name (only on hover) — the same obce as a
            list of named buttons, so nobody picks blind. */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {[...allMunicipalities]
            .sort((a, b) => a.name.localeCompare(b.name, "cs"))
            .map((m) => (
              <Button
                key={m.id}
                variant={!showAll && viewing === m.id ? "default" : "outline"}
                onClick={() => switchMunicipality(m.id)}
                className="h-auto min-h-11 whitespace-normal py-2 leading-tight"
              >
                {m.name}
              </Button>
            ))}
        </div>
        {allMunicipalitiesButton}
        {profile?.municipality_id && viewing !== profile.municipality_id && (
          <Button variant="ghost" onClick={() => switchMunicipality(profile.municipality_id!)} className="w-full h-11">
            Zpět na moji obec
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );

  // Signed-out visitor who hasn't picked a municipality to browse yet (brief §2 read-only browsing):
  // a short introduction to Lonvita first, with the map one click away in the switcher dialog.
  if (!viewing) {
    return (
      <>
        {switcherDialog}
        <LonvitaIntro onBrowse={() => setSwitcherOpen(true)} />
      </>
    );
  }

  const firstName = profile?.full_name?.trim().split(/\s+/)[0];
  const chip = (active: boolean) =>
    cn(
      "shrink-0 inline-flex min-h-11 items-center gap-2 rounded-full border-[1.5px] px-4 text-sm font-semibold transition-colors",
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
      active
        ? "bg-primary text-primary-foreground border-primary shadow-sm"
        : "bg-card text-foreground border-border hover:border-primary",
    );
  const showRecommended = recommended.length > 0 && filter === "all" && !categoryId && !day;

  return (
    <div className="animate-fade-in">
      {switcherDialog}
      {/* Hero — who's browsing where, with the soonest event beside it on wide screens. */}
      <section className="relative mx-3 mt-3 sm:mx-0 sm:mt-6 overflow-hidden rounded-3xl border border-border bg-card/60 hero-wash high-contrast:border-2 high-contrast:border-foreground">
        <BrandWave
          animated
          className="absolute -right-24 -top-10 h-72 w-[46rem] max-w-none opacity-20 high-contrast:hidden"
          strokeWidth={40}
        />
        <div className="relative grid gap-6 p-5 sm:p-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-center lg:gap-10">
          <div>
            <button
              type="button"
              onClick={() => setSwitcherOpen(true)}
              className="inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-semibold text-foreground shadow-sm hover:border-primary transition-colors"
              aria-label={`Procházíte: ${viewingName}. Změnit obec`}
            >
              {showAll ? <Globe2 className="h-4 w-4 text-accent-ink" aria-hidden /> : <MapPin className="h-4 w-4 text-accent-ink" aria-hidden />}
              <span>{viewingName}</span>
              <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden />
            </button>
            {firstName && <p className="mt-5 text-lg font-semibold text-muted-foreground">Dobrý den, {firstName}</p>}
            <h1 className={cn("text-4xl sm:text-5xl font-extrabold leading-[1.05] [text-wrap:balance]", firstName ? "mt-1" : "mt-5")}>
              Co se děje{" "}
              <em className="italic font-extrabold text-accent-ink">
                {showAll ? "ve všech obcích" : "u vás v obci"}
              </em>
            </h1>
            <p className="mt-3 max-w-md text-base text-muted-foreground">
              {user
                ? "Vyberte si akci, uložte si ji srdíčkem a přihlaste se."
                : "Prohlížet může každý. Na akci se přihlásíte po registraci."}
            </p>
          </div>
          {!loading && nextEvent && <NextEventSpotlight event={toCard(nextEvent)} />}
        </div>
      </section>

      {loading ? (
        <Loading />
      ) : (
        <>
          {/* When — a quick filter, or one exact day from the calendar. */}
          <div className="mt-6 flex flex-wrap items-center gap-2 px-4 sm:px-0" role="group" aria-label="Kdy">
            {([
              { key: "all", label: "Všechny" },
              { key: "today", label: "Dnes" },
              { key: "week", label: "Tento týden" },
            ] as { key: Filter; label: string }[]).map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={!day && filter === f.key}
                onClick={() => {
                  setFilter(f.key);
                  setDay(null);
                }}
                className={chip(!day && filter === f.key)}
              >
                {f.label}
              </button>
            ))}
            <DayFilter eventDates={eventDates} value={day} onChange={setDay} />
          </div>

          {/* What — the categories, each with how many events it has. */}
          <div className="mt-3 mb-6">
            <div className="flex gap-2 overflow-x-auto px-4 pb-2 sm:px-0 [scrollbar-width:thin]" role="group" aria-label="Kategorie">
              <button type="button" aria-pressed={!categoryId} onClick={() => updateCategory(null)} className={chip(!categoryId)}>
                Vše
                <span className={cn("rounded-full px-2 text-xs tabular-nums", !categoryId ? "bg-primary-foreground/20" : "bg-muted")}>
                  {events.length}
                </span>
              </button>
              {categories
                .filter((c) => (categoryCounts.get(c.id) ?? 0) > 0 || categoryId === c.id)
                .map((c) => {
                  const Icon = getCategoryIcon(c.icon);
                  const active = categoryId === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => updateCategory(active ? null : c.id)}
                      className={chip(active)}
                    >
                      <Icon className="h-4 w-4" aria-hidden />
                      {c.name}
                      <span className={cn("rounded-full px-2 text-xs tabular-nums", active ? "bg-primary-foreground/20" : "bg-muted")}>
                        {categoryCounts.get(c.id) ?? 0}
                      </span>
                    </button>
                  );
                })}
            </div>
          </div>

          {/* Doporučené */}
          {showRecommended && (
            <section className="mb-8" aria-labelledby="doporucene">
              <div className="flex items-center gap-2 px-4 sm:px-0 mb-3">
                <Sparkles className="h-5 w-5 text-accent-ink" aria-hidden />
                <h2 id="doporucene" className="text-xl font-bold">
                  Doporučené <em className="italic text-accent-ink">pro vás</em>
                </h2>
              </div>
              <div className="flex gap-3 overflow-x-auto px-4 pb-2 snap-x snap-mandatory sm:hidden">
                {recommended.map((e) => (
                  <div key={e.id} className="snap-start shrink-0 w-[82%]">
                    <EventCard event={toCard(e)} />
                  </div>
                ))}
              </div>
              <div className="hidden sm:grid gap-5 grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {recommended.map((e) => (
                  <EventCard key={e.id} event={toCard(e)} />
                ))}
              </div>
            </section>
          )}

          {/* Seznam */}
          <section className="px-4 sm:px-0 pb-8" aria-labelledby="vsechny-akce">
            <h2 id="vsechny-akce" className="mb-3 text-xl font-bold">
              {day ? "Akce ve vybraný den" : "Všechny akce"}{" "}
              <span className="text-base font-semibold text-muted-foreground tabular-nums">({filtered.length})</span>
            </h2>
            {filtered.length === 0 ? (
              <EmptyState
                title="Žádné akce"
                description={day ? "Ten den se nic nekoná. Zkuste jiný den v kalendáři." : "V této kategorii momentálně nic není. Zkuste jiný filtr."}
                action={
                  <Button
                    variant="outline"
                    onClick={() => {
                      setFilter("all");
                      setDay(null);
                      updateCategory(null);
                    }}
                  >
                    Zobrazit vše
                  </Button>
                }
              />
            ) : (
              <div className="grid gap-5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {filtered.map((e) => (
                  <EventCard key={e.id} event={toCard(e)} />
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export default function IndexPage() {
  return (
    <Suspense fallback={<Loading />}>
      <IndexContent />
    </Suspense>
  );
}
