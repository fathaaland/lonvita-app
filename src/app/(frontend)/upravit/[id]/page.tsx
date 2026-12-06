"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  getEvent,
  getMyAdministeredMunicipalityIds,
  getPendingCoOrganizers,
  updateEvent,
  EventRow,
  OrganizationRef,
} from "@/integrations/payload/queries";
import { PayloadApiError } from "@/integrations/payload/client";
import { useAuth } from "@/contexts/AuthContext";
import { RequireAuth } from "@/components/RequireAuth";
import { PageHeader } from "@/components/PageHeader";
import { Loading } from "@/components/Loading";
import { EmptyState } from "@/components/EmptyState";
import { EventForm, EventFormValues } from "@/components/EventForm";
import { sendFollowUpRequests } from "@/lib/eventFollowUpRequests";
import { isMunicipalityOrganization } from "@/lib/organizations";
import { toast } from "sonner";

const CZECHIA_CENTER: [number, number] = [49.8175, 15.473];

/** Edit an existing event — its organizer/co-organizer, the admin of its obec, or a superadmin
 * (mirrors Events.access.update). Saving a change participants can see notifies every registrant
 * in-app and by e-mail (Events.ts notifyRegistrantsOnEdit). */
function EditEventContent() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const router = useRouter();
  const { user, isSuperAdmin, volunteerPoolMunicipalityIds } = useAuth();
  const [event, setEvent] = useState<EventRow | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [isAdminHere, setIsAdminHere] = useState(false);
  const [isNeighbourObecAdmin, setIsNeighbourObecAdmin] = useState(false);
  const [volunteering, setVolunteering] = useState<"set" | "none" | "no-pool">("none");
  const [pendingCoOrganizations, setPendingCoOrganizations] = useState<OrganizationRef[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user || !id) return;
    let active = true;
    (async () => {
      const [ev, adminIds, pending] = await Promise.all([
        getEvent(id),
        getMyAdministeredMunicipalityIds(String(user.id)).catch(() => [] as string[]),
        getPendingCoOrganizers(id).catch(() => [] as OrganizationRef[]),
      ]);
      if (!active) return;
      setPendingCoOrganizations(pending);
      if (ev) {
        const uid = String(user.id);
        const isAdminHere = isSuperAdmin || (!!ev.municipality_id && adminIds.includes(ev.municipality_id));
        setIsAdminHere(isAdminHere);
        // The volunteering flag is the creator's alone — not a spolupořadatel's, not the obec's unless
        // it runs the event (Events guardIsVolunteering). Set straight away, no obec approval.
        // Putting it on also takes access to the obec's volunteer pool (lib/volunteers/pool).
        const reachesPool = isSuperAdmin || isAdminHere || (!!ev.municipality_id && volunteerPoolMunicipalityIds.includes(ev.municipality_id));
        setVolunteering(isSuperAdmin || ev.creator_for_viewer ? (reachesPool ? "set" : "no-pool") : "none");
        // Everyone organizing it edits it. Once it has taken place, nobody does (Events canUpdateEvent).
        // An admin of a neighbouring obec (mikroregion) that co-organizes the event as the obec.
        const coOrganizingObec = ev.co_organizations.some(
          (o) =>
            isMunicipalityOrganization(o) &&
            !!o.municipality_id &&
            o.municipality_id !== ev.municipality_id &&
            adminIds.includes(o.municipality_id),
        );
        setIsNeighbourObecAdmin(coOrganizingObec);
        setCanEdit(
          ev.status !== "finished" &&
            (isAdminHere || coOrganizingObec || ev.organizer_id === uid || ev.co_organizer_ids.includes(uid)),
        );
      }
      setEvent(ev);
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [user?.id, id, isSuperAdmin, volunteerPoolMunicipalityIds]);

  // Whether it's a draft is the creator's call alone (Events isDraft) — and a platform admin's.
  const mayDraft = !!event && !!user && (isSuperAdmin || event.organizer_id === String(user.id));

  const handleSubmit = async (values: EventFormValues) => {
    if (!user || !event) return;
    try {
      await updateEvent(event.id, {
        title: values.title,
        description: values.description,
        dateTime: values.dateTimeIso,
        endDateTime: values.endDateTimeIso,
        locationText: values.location.label,
        lat: values.location.lat,
        lng: values.location.lng,
        accessibilityTags: values.accessibilityTags,
        capacity: values.capacity,
        registrationApprovalMode: values.registrationApprovalMode,
        coOrganizations: values.coOrganizationIds.map(Number),
        categories: values.categoryIds.map(Number),
        ...(values.imageId ? { image: Number(values.imageId) } : {}),
        imagePositionX: values.imagePosition.x,
        imagePositionY: values.imagePosition.y,
        isPaid: values.isPaid,
        priceCents: values.isPaid ? values.priceCents : null,
        ...(volunteering !== "none" ? { isVolunteering: values.isVolunteering } : {}),
        ...(mayDraft ? { isDraft: values.isDraft } : {}),
      });

      if (values.isDraft && mayDraft) {
        toast.success(event.is_draft ? "Koncept uložen." : "Akce je zpátky v konceptu — vidíte ji jen vy.");
        router.push(`/akce/${event.id}`);
        return;
      }
      const sent = await sendFollowUpRequests(event.id, values.inviteOrganizationIds);
      // Only a change participants see (time, place, capacity… — Events NOTIFIABLE_EDIT_FIELDS) tells
      // them; hiding the event or editing its co-organizers doesn't.
      toast.success(
        event.is_draft && mayDraft
          ? sent
            ? `Akce zveřejněna, ${sent}.`
            : "Akce zveřejněna!"
          : sent
          ? `Akce upravena, ${sent}.`
          : "Akce upravena. Pokud se změnilo něco, co přihlášení vidí (třeba čas nebo místo), dostanou upozornění.",
      );
      router.push(`/akce/${event.id}`);
    } catch (error) {
      toast.error(
        error instanceof PayloadApiError && (error.status === 400 || error.status === 409)
          ? error.message
          : "Nepodařilo se uložit změny.",
      );
    }
  };

  if (loading || !user) return <><PageHeader title="Upravit akci" back /><Loading /></>;

  if (!event || !canEdit) {
    return (
      <div className="animate-fade-in sm:mx-auto sm:max-w-3xl">
        <PageHeader title="Upravit akci" back />
        <EmptyState
          title={event ? "Tuto akci nemůžete upravit" : "Akce nebyla nalezena"}
          description={
            event?.status === "finished"
              ? "Akce už proběhla — upravovat ji nejde. Přihlášené a docházku spravovat můžete dál."
              : event
                ? "Upravovat ji může pořadatel nebo admin obce."
                : undefined
          }
        />
      </div>
    );
  }

  return (
    <div className="animate-fade-in sm:mx-auto sm:max-w-3xl lg:max-w-6xl">
      <PageHeader title="Upravit akci" back />
      <EventForm
        userId={String(user.id)}
        initial={event}
        municipalityId={event.municipality_id ?? ""}
        municipalityCenter={event.lat != null && event.lng != null ? [event.lat, event.lng] : CZECHIA_CENTER}
        isObecAdmin={isAdminHere}
        isNeighbourObecAdmin={isNeighbourObecAdmin}
        volunteering={volunteering}
        runsAsObec={isMunicipalityOrganization(event.organization)}
        pendingCoOrganizations={pendingCoOrganizations}
        submitLabel={event.is_draft && mayDraft ? "Zveřejnit akci" : "Uložit změny"}
        draftLabel={mayDraft ? (event.is_draft ? "Uložit koncept" : "Vrátit do konceptu") : undefined}
        onSubmit={handleSubmit}
      />
    </div>
  );
}

export default function EditEventPage() {
  return (
    <RequireAuth>
      <EditEventContent />
    </RequireAuth>
  );
}
