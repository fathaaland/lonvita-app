"use client";

import { Heart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useFavorites } from "@/hooks/useFavorites";
import { cn } from "@/lib/utils";

/**
 * The heart that saves an event to Oblíbené. Hidden for visitors who aren't signed in — there's
 * nowhere to keep their list. `overlay` sits on a photo (a frosted disc that reads on any picture).
 */
export function FavoriteButton({
  eventId,
  eventTitle,
  variant = "overlay",
  className,
}: {
  eventId: string;
  eventTitle: string;
  variant?: "overlay" | "outline";
  className?: string;
}) {
  const { enabled, isFavorite, toggle } = useFavorites();
  if (!enabled) return null;
  const saved = isFavorite(eventId);

  return (
    <Button
      type="button"
      variant={variant === "overlay" ? "ghost" : "outline"}
      size="icon"
      aria-pressed={saved}
      aria-label={saved ? `Odebrat „${eventTitle}“ z oblíbených` : `Uložit „${eventTitle}“ do oblíbených`}
      title={saved ? "Odebrat z oblíbených" : "Uložit do oblíbených"}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toggle(eventId);
      }}
      className={cn(
        "h-11 w-11 shrink-0 rounded-full [&_svg]:size-5",
        variant === "overlay" &&
          "bg-card/85 text-foreground shadow-sm backdrop-blur-md hover:bg-card hover:text-foreground high-contrast:bg-card high-contrast:border-2 high-contrast:border-foreground",
        saved && "text-primary hover:text-primary",
        className,
      )}
    >
      <Heart
        aria-hidden
        className={cn("motion-safe:transition-transform motion-safe:duration-200", saved && "fill-current motion-safe:scale-110")}
      />
    </Button>
  );
}
