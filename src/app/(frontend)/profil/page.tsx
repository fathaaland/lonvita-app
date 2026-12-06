"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  getMyRegistrationsWithEvents,
  getMarketingConsent,
  setMarketingConsent,
} from "@/integrations/payload/queries";
import { useAuth } from "@/contexts/AuthContext";
import { SignOutButton } from "@/components/SignOutButton";
import { RequireAuth } from "@/components/RequireAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { AccessibilityControls } from "@/components/AccessibilityControls";
import { LogOut, Settings, ArrowLeft, Mail, ShieldCheck, Building2, Download, Heart, CalendarCheck, CheckCircle2, HandHeart, ChevronRight } from "lucide-react";
import { BrandWave } from "@/components/LonvitaLogo";
import { useFavorites } from "@/hooks/useFavorites";
import { toast } from "sonner";
import { VolunteerCard } from "@/components/VolunteerCard";
import { OrganizerRequestCard } from "@/components/OrganizerRequestCard";
import { NotificationPreferencesCard } from "@/components/NotificationPreferencesCard";
import { PersonalDetailsCard } from "@/components/PersonalDetailsCard";
import { DeleteAccountButton } from "@/components/DeleteAccountButton";
import { EventFeedbackCard } from "@/components/EventFeedbackCard";
import { AttendanceRecordCard } from "@/components/AttendanceRecordCard";
import { ProfileAvatarEditor } from "@/components/ProfileAvatarEditor";
import { mayRateEvent } from "@/lib/capacity";

const HOUR_MS = 60 * 60 * 1000;

function ProfileContent() {
  const router = useRouter();
  const { user, profile, isSuperAdmin, isAdmin, isOrganizer, organizerMunicipalityIds, administeredMunicipalityIds } = useAuth();
  const [stats, setStats] = useState({ upcoming: 0, attended: 0, volunteerHours: 0 });
  const [marketingConsent, setMarketingConsentState] = useState(false);
  const [savingConsent, setSavingConsent] = useState(false);

  useEffect(() => {
    if (!user) return;
    getMarketingConsent(String(user.id)).then(setMarketingConsentState);
  }, [user]);

  const toggleMarketingConsent = async (checked: boolean) => {
    if (!user) return;
    setSavingConsent(true);
    setMarketingConsentState(checked);
    try {
      await setMarketingConsent(String(user.id), checked);
    } catch {
      setMarketingConsentState(!checked);
      toast.error("Nepodařilo se uložit nastavení.");
    } finally {
      setSavingConsent(false);
    }
  };

  useEffect(() => {
    if (!user) return;
    (async () => {
      const now = Date.now();
      const regs = await getMyRegistrationsWithEvents(String(user.id));
      const approved = regs.filter((r) => r.status === "approved" && r.events);
      const endOf = (e: { date_time: string; end_date_time: string | null }) => new Date(e.end_date_time ?? e.date_time).getTime();
      const upcoming = approved.filter((r) => endOf(r.events!) >= now).length;
      // Where they really were — the pořadatel's attendance, or (unlimited capacity, no attendance
      // kept) staying signed up until it was over. The same test as who may rate it.
      const wentTo = approved.filter((r) =>
        mayRateEvent(
          { status: r.status, attendanceStatus: r.attendance_status },
          { capacity: r.events!.capacity, dateTime: r.events!.date_time, endDateTime: r.events!.end_date_time },
          now,
        ),
      );
      // Hours helped as a volunteer, from the events' own length; one without an end counts as an hour.
      const volunteerMs = wentTo
        .filter((r) => r.role === "volunteer")
        .reduce((sum, r) => sum + Math.max(HOUR_MS, endOf(r.events!) - new Date(r.events!.date_time).getTime()), 0);
      setStats({ upcoming, attended: wentTo.length, volunteerHours: Math.round(volunteerMs / HOUR_MS) });
    })();
  }, [user]);

  const favorites = useFavorites();
  const roleLabel = isSuperAdmin ? "Superadmin" : isAdmin ? "Admin obce" : isOrganizer ? "Organizátor" : "Účastník";

  // The places a role opens — tiles beside the settings, not a column of grey buttons.
  const shortcuts = [
    { href: "/oblibene", icon: Heart, label: "Oblíbené akce", hint: favorites.count ? `${favorites.count} uložených` : "Akce se srdíčkem", show: !isSuperAdmin },
    { href: "/organizace", icon: Building2, label: "Organizace", hint: "Kdo s vámi pořádá", show: isOrganizer },
    {
      href: "/import",
      icon: Download,
      label: "Import akcí",
      hint: "Akce z webu obce",
      // An organizer's own import (an obec admin's is in Administrace obce) — the bottom bar has no room.
      show: organizerMunicipalityIds.some((id) => !administeredMunicipalityIds.includes(id)),
    },
    { href: "/admin-obce", icon: Settings, label: "Administrace obce", hint: "Přehled a nastavení", show: isAdmin },
    { href: "/superadmin", icon: ShieldCheck, label: "Panel superadmina", hint: "Celá platforma", show: isSuperAdmin },
  ].filter((x) => x.show);

  return (
    <div className="animate-fade-in pb-8 lg:mx-auto lg:max-w-5xl">
      <section className="relative mx-3 mt-3 overflow-hidden rounded-3xl border border-border bg-card/60 hero-wash sm:mx-0 sm:mt-6 high-contrast:border-2 high-contrast:border-foreground">
        <BrandWave animated strokeWidth={40} className="absolute -left-24 bottom-[-6rem] h-64 w-[44rem] max-w-none opacity-15 high-contrast:hidden" />
        <div className="relative flex items-start justify-between gap-2 p-3 sm:p-4">
          <Button variant="ghost" size="icon" onClick={() => router.back()} className="h-11 w-11 rounded-full bg-card/70" aria-label="Zpět">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          {!isSuperAdmin && (
            <Button asChild variant="outline" className="relative h-11 rounded-full gap-2 bg-card px-4">
              <Link href="/oblibene" aria-label={favorites.count ? `Oblíbené akce, ${favorites.count}` : "Oblíbené akce"}>
                <Heart className={favorites.count ? "fill-current text-primary" : undefined} aria-hidden />
                <span className="hidden sm:inline">Oblíbené</span>
                {favorites.count > 0 && (
                  <span className="rounded-full bg-primary px-2 text-xs font-bold tabular-nums text-primary-foreground" aria-hidden>
                    {favorites.count}
                  </span>
                )}
              </Link>
            </Button>
          )}
        </div>
        <div className="relative flex flex-col items-center gap-4 px-5 pb-6 text-center sm:flex-row sm:items-end sm:px-8 sm:pb-8 sm:text-left">
          <ProfileAvatarEditor />
          <div className="min-w-0">
            <span className="eyebrow">{roleLabel}</span>
            <h1 className="mt-1 text-3xl sm:text-4xl font-extrabold leading-tight break-words">
              {profile?.full_name?.split(/\s+/)[0]}{" "}
              <em className="italic text-accent-ink">{profile?.full_name?.split(/\s+/).slice(1).join(" ")}</em>
            </h1>
          </div>
        </div>
      </section>

      <div className="mt-4 grid grid-cols-3 gap-3 px-4 sm:px-0">
        {[
          { num: stats.upcoming, label: "Nadcházející", icon: CalendarCheck },
          { num: stats.attended, label: "Navštíveno", icon: CheckCircle2 },
          { num: stats.volunteerHours, label: "Dobr. hodin", icon: HandHeart },
        ].map((st) => (
          <div key={st.label} className="rounded-2xl border border-border bg-card p-3 text-center shadow-sm sm:p-4 high-contrast:border-2 high-contrast:border-foreground">
            <st.icon className="mx-auto h-5 w-5 text-accent-ink" aria-hidden />
            <div className="mt-1 text-2xl font-extrabold tabular-nums tracking-tight">{st.num}</div>
            <div className="text-xs font-semibold text-muted-foreground">{st.label}</div>
          </div>
        ))}
      </div>

      {shortcuts.length > 0 && (
        <nav aria-label="Rychlé odkazy" className="mt-4 grid gap-3 px-4 sm:grid-cols-2 sm:px-0 lg:grid-cols-3">
          {shortcuts.map((x) => (
            <Link
              key={x.href}
              href={x.href}
              className="group flex items-center gap-3 rounded-2xl border border-border bg-card p-4 shadow-sm transition-colors hover:border-primary high-contrast:border-2 high-contrast:border-foreground"
            >
              <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary-soft text-accent-ink" aria-hidden>
                <x.icon className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold">{x.label}</span>
                <span className="block truncate text-sm text-muted-foreground">{x.hint}</span>
              </span>
              <ChevronRight className="h-5 w-5 text-muted-foreground motion-safe:transition-transform group-hover:translate-x-0.5" aria-hidden />
            </Link>
          ))}
        </nav>
      )}

      <div className="px-4 pt-4 sm:px-0 grid gap-4 lg:grid-cols-2 lg:items-start">
        <div className="space-y-4">
        <Card>
          <CardContent className="p-4">
            <AccessibilityControls />
          </CardContent>
        </Card>

        <PersonalDetailsCard />

        <NotificationPreferencesCard />
        </div>

        <div className="space-y-4">
        <EventFeedbackCard />

        {!isSuperAdmin && <AttendanceRecordCard />}

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Mail className="h-5 w-5 text-muted-foreground mt-0.5 shrink-0" />
                <div>
                  <Label htmlFor="marketing-consent" className="text-base font-semibold">
                    Novinky a tipy na akce e-mailem
                  </Label>
                  <p className="text-sm text-muted-foreground mt-0.5">
                    Doplňkové tipy navíc — nezávisle na notifikacích výše.
                  </p>
                </div>
              </div>
              <Switch
                id="marketing-consent"
                checked={marketingConsent}
                onCheckedChange={toggleMarketingConsent}
                disabled={savingConsent}
              />
            </div>
          </CardContent>
        </Card>

        {/* Decides itself whether there is anything to ask for in the home obec. */}
        <OrganizerRequestCard />
        <VolunteerCard />

        <SignOutButton>
          <Button variant="outline" className="w-full h-14 text-base">
            <LogOut className="h-5 w-5" /> Odhlásit se
          </Button>
        </SignOutButton>

        {/* A platform admin's account can't be deleted through the app (shared/anonymizeUser). */}
        {!isSuperAdmin && <DeleteAccountButton />}
        </div>
      </div>
    </div>
  );
}

export default function ProfilePage() {
  return (
    <RequireAuth>
      <ProfileContent />
    </RequireAuth>
  );
}
