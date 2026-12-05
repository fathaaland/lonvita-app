"use client";

import { useState } from "react";
import { Flame } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PayloadApiError, post } from "@/integrations/payload/client";

/** What the superadmin may delete for good — the keys of the endpoint's list (api/superadmin/force-delete). */
export type ForceDeletableCollection =
  | "municipalities"
  | "microregions"
  | "users"
  | "events"
  | "user-roles"
  | "organizations";

interface Props {
  collection: ForceDeletableCollection;
  id: string;
  /** Shown in the dialog and typed back to confirm — the obec's name, the e-mail, the event's title. */
  name: string;
  /** What else goes with it, in a sentence. */
  consequence: string;
  onDeleted: () => void;
}

/**
 * The superadmin's "Smazat natrvalo": no refusal for upcoming events, events the person or organization
 * runs, the last admin… — and nobody is told. Typing the name back is the guard against a slip.
 */
export function ForceDeleteButton({ collection, id, name, consequence, onDeleted }: Props) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const matches = typed.trim() === name.trim();

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await post("/superadmin/force-delete", { collection, id });
      toast.success(`„${name}“ je natrvalo smazané.`);
      setOpen(false);
      onDeleted();
    } catch (error) {
      toast.error(error instanceof PayloadApiError && error.status < 500 ? error.message : "Smazání se nepodařilo.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        setOpen(next);
        if (!next) setTyped("");
      }}
    >
      <AlertDialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0 text-destructive/70 hover:text-destructive"
          aria-label="Smazat natrvalo"
          title="Smazat natrvalo"
        >
          <Flame className="h-4 w-4" />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Smazat natrvalo „{name}“?</AlertDialogTitle>
          <AlertDialogDescription>
            {consequence} Žádné hlídání se neuplatní a nikdo nedostane upozornění. Nejde to vrátit zpět.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-1.5">
          <label htmlFor={`force-${collection}-${id}`} className="text-sm">
            Pro potvrzení opište <strong>{name}</strong>
          </label>
          <Input
            id={`force-${collection}-${id}`}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            disabled={busy}
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Zrušit</AlertDialogCancel>
          <Button variant="destructive" onClick={handleConfirm} disabled={!matches || busy}>
            {busy ? "Mažu…" : "Smazat natrvalo"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
