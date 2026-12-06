"use client";

import { ReactNode } from "react";
import { BrandWave } from "@/components/LonvitaLogo";
import { cn } from "@/lib/utils";

/**
 * A page's opening block in the "vlnka" design: a big title with its last words in italic purple,
 * a line under it, actions on the right, and the brand wave drawn faintly behind. Not sticky —
 * pages that need a sticky bar with Back keep PageHeader.
 */
export function PageHero({
  title,
  accent,
  subtitle,
  eyebrow,
  right,
  children,
  className,
}: {
  title: string;
  /** Words after the title, set in italic purple — "Moje *akce*". */
  accent?: string;
  subtitle?: ReactNode;
  eyebrow?: ReactNode;
  right?: ReactNode;
  /** Under the text — stat tiles, a tab bar. */
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "relative mx-3 mt-3 overflow-hidden rounded-3xl border border-border bg-card/60 hero-wash sm:mx-0 sm:mt-6",
        "high-contrast:border-2 high-contrast:border-foreground",
        className,
      )}
    >
      <BrandWave
        animated
        strokeWidth={40}
        className="absolute -right-32 -top-16 h-64 w-[40rem] max-w-none opacity-15 high-contrast:hidden"
      />
      <div className="relative p-5 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            {eyebrow && <p className="eyebrow mb-2">{eyebrow}</p>}
            <h1 className="text-4xl sm:text-5xl font-extrabold leading-[1.05] [text-wrap:balance] break-words">
              {title}
              {accent && (
                <>
                  {" "}
                  <em className="italic text-accent-ink">{accent}</em>
                </>
              )}
            </h1>
            {subtitle && <p className="mt-2 max-w-xl text-base text-muted-foreground">{subtitle}</p>}
          </div>
          {right && <div className="flex shrink-0 flex-wrap gap-2">{right}</div>}
        </div>
        {children && <div className="mt-6">{children}</div>}
      </div>
    </section>
  );
}

/** A number with its label, for a hero's row of stats. */
export function HeroStat({ value, label, icon }: { value: ReactNode; label: string; icon?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 shadow-sm high-contrast:border-2 high-contrast:border-foreground">
      {icon && (
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-accent-ink" aria-hidden>
          {icon}
        </span>
      )}
      <div className="min-w-0">
        <p className="text-2xl font-extrabold leading-none tabular-nums">{value}</p>
        <p className="mt-1 text-xs font-semibold text-muted-foreground">{label}</p>
      </div>
    </div>
  );
}
