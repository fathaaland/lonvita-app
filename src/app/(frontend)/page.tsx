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
import { isToday, isThisWeek, isPast } from "@/lib/date";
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
      if (filter === "today") return isToday(e.date_time);
      if (filter === "week") return isThisWeek(e.date_time);
      return true;
    });
  }, [events, filter, categoryId]);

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

  return (
    <div className="animate-fade-in">
      {switcherDialog}
      {/* Header */}
      <header className="px-4 pt-6 pb-4">
        <button
          onClick={() => setSwitcherOpen(true)}
          className="flex items-center gap-1.5 text-sm text-muted-foreground mb-1 hover:text-foreground transition-colors"
        >
          {showAll ? <Globe2 className="h-4 w-4" /> : <MapPin className="h-4 w-4" />}
          <span className="font-semibold">{viewingName}</span>
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
        <h1 className="text-3xl font-extrabold leading-tight">{showAll ? "Akce ze všech obcí" : "Akce v obci"}</h1>
        <p className="text-muted-foreground mt-1">
          {user ? "Vyberte si akci a přihlaste se." : "Registrace na akci vyžaduje přihlášení."}
        </p>
      </header>

      {loading ? (
        <Loading />
      ) : (
        <>
          {/* Doporučené */}
          {recommended.length > 0 && filter === "all" && !categoryId && (
            <section className="mb-6">
              <div className="flex items-center gap-2 px-4 mb-3">
                <Sparkles className="h-5 w-5 text-accent" />
                <h2 className="text-lg font-bold">Doporučené pro vás</h2>
              </div>
              <div className="flex gap-3 overflow-x-auto px-4 pb-2 snap-x snap-mandatory sm:hidden">
                {recommended.map((e) => (
                  <div key={e.id} className="snap-start shrink-0 w-[78%]">
                    <EventCard event={toCard(e)} />
                  </div>
                ))}
              </div>
              <div className="hidden sm:grid gap-4 grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 px-4">
                {recommended.map((e) => (
                  <EventCard key={e.id} event={toCard(e)} />
                ))}
              </div>
            </section>
          )}

          {/* Filtry */}
          <div className="px-4 mb-3">
            <div className="flex gap-2">
              {([
                { key: "all", label: "Všechny" },
                { key: "today", label: "Dnes" },
                { key: "week", label: "Tento týden" },
              ] as { key: Filter; label: string }[]).map((f) => (
                <button
                  key={f.key}
                  onClick={() => setFilter(f.key)}
                  className={cn(
                    "px-4 py-2 rounded-full text-sm font-semibold transition-colors border-[1.5px]",
                    filter === f.key
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-card text-foreground border-border hover:border-brand-purple",
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Kategorie */}
          <div className="mb-4">
            <div className="flex gap-2 overflow-x-auto px-4 pb-2">
              <button
                onClick={() => updateCategory(null)}
                className={cn(
                  "shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border-[1.5px] transition-colors",
                  !categoryId
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-card text-foreground border-border hover:border-brand-purple",
                )}
              >
                Vše
              </button>
              {categories.map((c) => {
                const Icon = getCategoryIcon(c.icon);
                const active = categoryId === c.id;
                return (
                  <button
                    key={c.id}
                    onClick={() => updateCategory(active ? null : c.id)}
                    className={cn(
                      "shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border-[1.5px] transition-colors",
                      active
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-card text-foreground border-border hover:border-brand-purple",
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {c.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Seznam */}
          <section className="px-4">
            {filtered.length === 0 ? (
              <EmptyState
                title="Žádné akce"
                description="V této kategorii momentálně nic není. Zkuste jiný filtr."
                action={
                  <Button variant="outline" onClick={() => { setFilter("all"); setCategoryId(null); }}>
                    Zobrazit vše
                  </Button>
                }
              />
            ) : (
              <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {filtered.map((e) => <EventCard key={e.id} event={toCard(e)} />)}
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
