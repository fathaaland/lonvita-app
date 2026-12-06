"use client";

import { useMemo, useState } from "react";
import { CalendarDays, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { pragueDateKey } from "@/lib/date";
import { cn } from "@/lib/utils";

const keyToDate = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const dateToKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** "Vybrat den" — a calendar in a popover, the days that have an event marked with a dot.
 * `value` / `onChange` are Prague calendar days, "YYYY-MM-DD". */
export function DayFilter({
  eventDates,
  value,
  onChange,
}: {
  eventDates: string[];
  value: string | null;
  onChange: (day: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const hasEvent = useMemo(() => [...new Set(eventDates.map(pragueDateKey))].map(keyToDate), [eventDates]);
  const today = keyToDate(pragueDateKey(new Date().toISOString()));
  const selected = value ? keyToDate(value) : undefined;
  const label = selected
    ? selected.toLocaleDateString("cs-CZ", { weekday: "short", day: "numeric", month: "numeric" })
    : "Vybrat den";

  return (
    <div className="inline-flex items-center">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant={value ? "default" : "outline"}
            className={cn("h-11 gap-2 rounded-full px-4 font-semibold", value && "rounded-r-none pr-3")}
            aria-label={value ? `Vybraný den: ${label}. Změnit den` : "Vybrat den v kalendáři"}
          >
            <CalendarDays className="h-5 w-5" aria-hidden />
            <span className="first-letter:uppercase">{label}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto p-3">
          <Calendar
            mode="single"
            selected={selected}
            defaultMonth={selected ?? today}
            disabled={{ before: today }}
            modifiers={{ hasEvent }}
            onSelect={(date) => {
              onChange(date ? dateToKey(date) : null);
              setOpen(false);
            }}
          />
          <p className="mt-2 flex items-center gap-2 px-1 text-xs text-muted-foreground">
            <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden /> V ten den je nějaká akce
          </p>
        </PopoverContent>
      </Popover>
      {value && (
        <Button
          variant="default"
          size="icon"
          onClick={() => onChange(null)}
          className="h-11 w-11 rounded-full rounded-l-none border-l border-primary-foreground/30"
          aria-label="Zrušit výběr dne"
        >
          <X className="h-4 w-4" aria-hidden />
        </Button>
      )}
    </div>
  );
}
