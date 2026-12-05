"use client";

import { Home, CalendarHeart, PlusCircle, User, Shield, Bell } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { useUnreadNotificationCount } from "@/hooks/useUnreadNotificationCount";
import { cn } from "@/lib/utils";
import { UnreadBadge, unreadLabel } from "@/components/UnreadBadge";

export function BottomNav() {
  const {
    user,
    isSuperAdmin,
    isAdmin,
    isOrganizer,
    administeredMunicipalityIds,
    creatableMunicipalityIds,
    viewingMunicipalityId,
  } = useAuth();
  const pathname = usePathname();
  const unreadCount = useUnreadNotificationCount();
  const [nav, setNav] = useState<HTMLElement | null>(null);
  const navRef = useCallback((el: HTMLElement | null) => setNav(el), []);

  // What a sticky bar at the bottom of a page (the event's "Přihlásit se") stands on — the nav's real
  // height, safe area included, and 0 where the nav isn't shown (hidden on sm+ wide pages, signed out).
  useEffect(() => {
    const root = document.documentElement;
    if (!nav) return;
    const observer = new ResizeObserver(() => root.style.setProperty("--bottom-nav-h", `${nav.offsetHeight}px`));
    observer.observe(nav);
    return () => {
      observer.disconnect();
      root.style.setProperty("--bottom-nav-h", "0px");
    };
  }, [nav]);

  if (!user) return null;
  if (["/auth", "/onboarding", "/reset-password"].some((p) => pathname.startsWith(p))) return null;

  // `viewingMunicipalityId` is the obec the home page's switcher is currently browsing — not
  // necessarily one this admin/organizer actually holds a role in (brief §"uživatel není vázaný
  // lokací"). `null` = not yet known/default, treated as "own obec". Actual creation is always
  // scoped server-side regardless of this; this only keeps the navbar from suggesting an action
  // that isn't actually available while browsing a municipality they don't administer.
  // Where they may found events at all — an obec that founds its events itself takes none from its
  // organizers (Events canCreateEvent).
  const canCreateHere =
    creatableMunicipalityIds.length > 0 &&
    (viewingMunicipalityId == null || creatableMunicipalityIds.includes(viewingMunicipalityId));
  const canManageObecHere =
    viewingMunicipalityId == null || administeredMunicipalityIds.includes(viewingMunicipalityId);

  // A platform superadmin only ever operates inside the /superadmin panel — no home feed,
  // no personal event history, no profile settings.
  const items: { to: string; icon: typeof Home; label: string; badge?: number }[] = isSuperAdmin
    ? [{ to: "/superadmin", icon: Shield, label: "Superadmin" }]
    : [
        { to: "/", icon: Home, label: "Domů" },
        { to: "/moje-akce", icon: CalendarHeart, label: "Moje akce" },
        ...(isOrganizer && canCreateHere ? [{ to: "/vytvorit", icon: PlusCircle, label: "Vytvořit" }] : []),
        ...(isAdmin && canManageObecHere ? [{ to: "/admin-obce", icon: Shield, label: "Obec" }] : []),
        { to: "/oznameni", icon: Bell, label: "Oznámení", badge: unreadCount },
        { to: "/profil", icon: User, label: "Profil" },
      ];

  return (
    <nav
      ref={navRef}
      className="fixed bottom-0 inset-x-0 z-40 border-t border-border bg-card/95 backdrop-blur"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="mx-auto max-w-[480px] grid" style={{ gridTemplateColumns: `repeat(${items.length}, 1fr)` }}>
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = item.to === "/" ? pathname === "/" : pathname.startsWith(item.to);
          return (
            <Link
              key={item.to}
              href={item.to}
              aria-label={item.badge ? `${item.label}, ${unreadLabel(item.badge)}` : undefined}
              className={cn(
                "flex flex-col items-center justify-center gap-1 py-2 text-xs font-semibold transition-colors",
                "min-h-[64px]",
                isActive ? "text-brand-purple-dark" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span
                className={cn(
                  "relative inline-flex items-center justify-center rounded-full transition-colors",
                  isActive ? "bg-brand-purple-pale px-4 py-1" : "px-2 py-1",
                )}
              >
                <Icon className={cn("h-6 w-6", isActive && "stroke-[2.5]")} />
                <UnreadBadge count={item.badge ?? 0} ringClassName="ring-card" className="-top-1 left-1/2 ml-1" />
              </span>
              <span>{item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
