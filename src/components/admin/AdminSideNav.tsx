'use client'

import { cn } from '@/lib/utils'
import { UnreadBadge } from '@/components/UnreadBadge'
import {
  BarChart3,
  CalendarRange,
  HandHeart,
  ClipboardList,
  Megaphone,
  Users,
  Download,
  Settings,
  LucideIcon,
} from 'lucide-react'

export const ADMIN_NAV: { value: string; label: string; icon: LucideIcon }[] = [
  { value: 'overview', label: 'Přehled', icon: BarChart3 },
  { value: 'events', label: 'Akce', icon: CalendarRange },
  { value: 'messages', label: 'Zprávy', icon: Megaphone },
  { value: 'volunteers', label: 'Dobrovolníci', icon: HandHeart },
  { value: 'organizers', label: 'Organizátoři', icon: Users },
  { value: 'requests', label: 'Žádosti', icon: ClipboardList },
  { value: 'import', label: 'Import akcí', icon: Download },
  { value: 'settings', label: 'Nastavení', icon: Settings },
]

interface Props {
  value: string
  onChange: (v: string) => void
  /** Items waiting on the admin, per section — e.g. undecided requests. */
  badges?: Partial<Record<string, number>>
}

export function AdminSideNav({ value, onChange, badges = {} }: Props) {
  return (
    <aside className="hidden md:block w-60 shrink-0">
      <div className="sticky top-20 space-y-1 rounded-2xl bg-card border border-border p-3">
        <div className="eyebrow px-3 pt-1 pb-2">Přehled obce</div>
        {ADMIN_NAV.map((item) => {
          const Icon = item.icon
          const active = value === item.value
          return (
            <button
              key={item.value}
              onClick={() => onChange(item.value)}
              className={cn(
                'w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors relative',
                active
                  ? 'bg-brand-purple-pale text-brand-purple-dark'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted',
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="flex-1 text-left">{item.label}</span>
              {(badges[item.value] ?? 0) > 0 && (
                <>
                  <UnreadBadge count={badges[item.value]!} className="static" />
                  <span className="sr-only">{`, čeká na vyřízení: ${badges[item.value]}`}</span>
                </>
              )}
            </button>
          )
        })}
      </div>
    </aside>
  )
}
