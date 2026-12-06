'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import { useUnreadNotificationCount } from '@/hooks/useUnreadNotificationCount'
import { LonvitaLogo } from '@/components/LonvitaLogo'
import { UnreadBadge, unreadLabel } from '@/components/UnreadBadge'
import { SignOutButton } from '@/components/SignOutButton'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Bell, LogOut } from 'lucide-react'

/**
 * Horní navigace zobrazená pouze na "wide" stránkách (Admin, Manage)
 * a jen od breakpointu md nahoru. Na mobilu zůstává spodní BottomNav.
 */
export function TopNav() {
  const {
    user,
    isSuperAdmin,
    isAdmin,
    isOrganizer,
    administeredMunicipalityIds,
    organizerMunicipalityIds,
    creatableMunicipalityIds,
    viewingMunicipalityId,
    profile,
  } = useAuth()
  const pathname = usePathname()
  const unreadCount = useUnreadNotificationCount()

  // The /superadmin panel IS the entire app for a platform superadmin — no other section
  // to navigate to, so no top bar at all (it has its own header with a logout action).
  if (!user || isSuperAdmin) return null

  // `viewingMunicipalityId` is the obec the home page's switcher is currently browsing — not
  // necessarily one this admin/organizer actually holds a role in (brief §"uživatel není vázaný
  // lokací"). `null` = not yet known/default, treated as "own obec". Actual creation is always
  // scoped server-side regardless of this; this only keeps the navbar from suggesting an action
  // that isn't actually available while browsing a municipality they don't administer.
  // Where they may found events at all — an obec that founds its events itself takes none from its
  // organizers (Events canCreateEvent).
  const canCreateHere =
    creatableMunicipalityIds.length > 0 &&
    (viewingMunicipalityId == null || creatableMunicipalityIds.includes(viewingMunicipalityId))
  const canManageObecHere =
    viewingMunicipalityId == null || administeredMunicipalityIds.includes(viewingMunicipalityId)

  const links: { to: string; label: string; end?: boolean }[] = [
    { to: '/', label: 'Domů', end: true },
    { to: '/moje-akce', label: 'Moje akce' },
    ...(isOrganizer && canCreateHere ? [{ to: '/vytvorit', label: 'Vytvořit' }] : []),
    ...(isAdmin && canManageObecHere ? [{ to: '/admin-obce', label: 'Přehled obce' }] : []),
    // The organization they run events as — the obec's own one for its admin.
    ...(isOrganizer ? [{ to: '/organizace', label: 'Organizace' }] : []),
    // Their own import — where they organize without administering the obec (an admin's is in Přehled obce).
    ...(organizerMunicipalityIds.some((id) => !administeredMunicipalityIds.includes(id))
      ? [{ to: '/import', label: 'Import akcí' }]
      : []),
    // Their own card in the volunteer pool — there only while they're in it.
    ...(profile?.is_volunteer ? [{ to: `/dobrovolnik/${user.id}`, label: 'Dobrovolník' }] : []),
    { to: '/profil', label: 'Profil' },
  ]

  return (
    // A frosted pill floating over the page (design "vlnka") — the page scrolls under it.
    <header className="hidden sm:block sticky top-0 z-40 px-6 pt-3 lg:px-10 xl:px-16">
      <div className="glass-bar mx-auto w-full 2xl:max-w-[1568px] h-14 rounded-full shadow-soft px-1.5 flex items-center gap-3">
        {/* Shaped like the links beside it — a 44 px pill, so its focus ring sits evenly around the logo. */}
        <Link
          href="/"
          className="shrink-0 inline-flex h-11 items-center rounded-full pl-3 pr-4 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Lonvita – domů"
        >
          <LonvitaLogo size="sm" />
        </Link>
        <nav aria-label="Hlavní" className="flex items-center gap-1 flex-1 min-w-0 overflow-x-auto [scrollbar-width:none]">
          {links.map((l) => {
            const isActive = l.end ? pathname === l.to : pathname.startsWith(l.to)
            return (
              <Link
                key={l.to}
                href={l.to}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'inline-flex items-center px-4 rounded-full text-sm font-semibold whitespace-nowrap transition-colors',
                  isActive
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted',
                )}
              >
                {l.label}
              </Link>
            )
          })}
        </nav>
        <Link
          href="/oznameni"
          className="relative h-11 w-11 shrink-0 rounded-full inline-flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          aria-label={unreadCount > 0 ? `Oznámení, ${unreadLabel(unreadCount)}` : 'Oznámení'}
        >
          <Bell className="h-5 w-5" />
          <UnreadBadge count={unreadCount} className="top-1 right-1" />
        </Link>
        <SignOutButton>
          <Button variant="ghost" size="sm" className="gap-2 rounded-full h-11 px-4">
            <LogOut className="h-4 w-4" />
            <span className="hidden lg:inline">Odhlásit</span>
            <span className="sr-only lg:hidden">Odhlásit</span>
          </Button>
        </SignOutButton>
      </div>
    </header>
  )
}
