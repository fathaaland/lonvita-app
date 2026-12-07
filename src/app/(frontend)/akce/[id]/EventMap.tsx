"use client";

import { useState } from "react";
import { MapPin } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * The Google map of the venue, loaded only when the visitor asks for it. Embedded straight away it
 * would hand Google the visitor's IP address and let it set its cookies on every event detail —
 * without consent, while the privacy page promises technical cookies only (§ 89 odst. 3 zákona
 * č. 127/2005 Sb.). A click is the consent; nothing is remembered, the next detail asks again.
 */
export function EventMap({ src, place }: { src: string; place: string }) {
  const [shown, setShown] = useState(false);
  const box = "w-full h-72 sm:h-[28rem]";

  if (shown) {
    return (
      <div className="rounded-2xl overflow-hidden border border-border">
        <iframe title={`Mapa: ${place}`} src={src} className={`${box} border-0`} loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
      </div>
    );
  }
  return (
    <div className={`${box} rounded-2xl border border-border bg-muted/40 flex flex-col items-center justify-center gap-3 p-6 text-center`}>
      <MapPin className="h-8 w-8 text-accent-ink" aria-hidden="true" />
      <p className="font-semibold max-w-sm">{place}</p>
      <Button type="button" variant="outline" className="h-12 text-base" onClick={() => setShown(true)}>
        Zobrazit mapu
      </Button>
      <p className="text-sm text-muted-foreground max-w-sm">
        Mapa se načte ze služby Google, která tím uvidí vaši IP adresu a může uložit své cookies.
      </p>
    </div>
  );
}
