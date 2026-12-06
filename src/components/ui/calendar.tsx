"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { DayPicker } from "react-day-picker";
import { cs } from "react-day-picker/locale";

import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type CalendarProps = React.ComponentProps<typeof DayPicker>;

/** shadcn Calendar (react-day-picker 9) in Czech, with 44 px day cells — big enough to hit for
 * everyone the app is for. `modifiers.hasEvent` days get a dot under the number. */
function Calendar({ className, classNames, modifiersClassNames, showOutsideDays = true, ...props }: CalendarProps) {
  return (
    <DayPicker
      locale={cs}
      showOutsideDays={showOutsideDays}
      className={cn("p-1", className)}
      classNames={{
        months: "relative flex flex-col gap-4 sm:flex-row",
        month: "flex flex-col gap-3",
        month_caption: "flex h-11 items-center justify-center",
        caption_label: "text-base font-bold first-letter:uppercase",
        nav: "absolute inset-x-0 top-0 flex items-center justify-between",
        button_previous: cn(buttonVariants({ variant: "ghost", size: "icon" }), "h-11 w-11 rounded-full z-10"),
        button_next: cn(buttonVariants({ variant: "ghost", size: "icon" }), "h-11 w-11 rounded-full z-10"),
        month_grid: "w-full border-collapse",
        weekdays: "flex",
        weekday: "w-11 text-xs font-semibold uppercase text-muted-foreground",
        week: "mt-1 flex w-full",
        day: "relative h-11 w-11 p-0 text-center text-sm",
        day_button: cn(
          buttonVariants({ variant: "ghost" }),
          "h-11 w-11 rounded-full p-0 font-semibold tabular-nums aria-selected:opacity-100",
        ),
        selected:
          "[&>button]:bg-primary [&>button]:text-primary-foreground [&>button:hover]:bg-primary [&>button:hover]:text-primary-foreground",
        today: "[&>button]:ring-2 [&>button]:ring-inset [&>button]:ring-primary",
        outside: "text-muted-foreground opacity-50",
        disabled: "text-muted-foreground opacity-40",
        hidden: "invisible",
        ...classNames,
      }}
      modifiersClassNames={{
        hasEvent:
          "after:absolute after:bottom-1 after:left-1/2 after:h-1.5 after:w-1.5 after:-translate-x-1/2 after:rounded-full after:bg-primary after:content-[''] [&[aria-selected]]:after:bg-primary-foreground",
        ...modifiersClassNames,
      }}
      components={{
        Chevron: ({ orientation }) =>
          orientation === "left" ? <ChevronLeft className="h-5 w-5" aria-hidden /> : <ChevronRight className="h-5 w-5" aria-hidden />,
      }}
      {...props}
    />
  );
}
Calendar.displayName = "Calendar";

export { Calendar };
