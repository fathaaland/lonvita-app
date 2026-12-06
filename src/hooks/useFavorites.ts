"use client";

import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { PayloadApiError } from "@/integrations/payload/client";
import { addFavorite, getMyFavoriteIds, removeFavorite } from "@/integrations/payload/queries";
import { queryKeys } from "@/lib/query/keys";

const EMPTY = new Map<string, string>();

/**
 * The viewer's saved events — one shared query (every heart on the page reads it), toggled
 * optimistically: the heart fills at once and goes back if the server says no.
 */
export function useFavorites() {
  const { user } = useAuth();
  const userId = user ? String(user.id) : null;
  const client = useQueryClient();
  const key = queryKeys.favorites.ids(userId ?? "anon");

  const { data } = useQuery({
    queryKey: key,
    queryFn: getMyFavoriteIds,
    enabled: !!userId,
    staleTime: 5 * 60_000,
  });
  const ids = data ?? EMPTY;

  const mutation = useMutation({
    mutationFn: async ({ eventId, favoriteId }: { eventId: string; favoriteId?: string }) => {
      if (favoriteId) {
        await removeFavorite(favoriteId);
        return { eventId, favoriteId: undefined };
      }
      return { eventId, favoriteId: await addFavorite(eventId) };
    },
    onMutate: async ({ eventId, favoriteId }) => {
      await client.cancelQueries({ queryKey: key });
      const previous = client.getQueryData<Map<string, string>>(key);
      const next = new Map(previous ?? EMPTY);
      if (favoriteId) next.delete(eventId);
      else next.set(eventId, "pending");
      client.setQueryData(key, next);
      return { previous };
    },
    onSuccess: ({ eventId, favoriteId }) => {
      client.setQueryData<Map<string, string>>(key, (current) => {
        const next = new Map(current ?? EMPTY);
        if (favoriteId) next.set(eventId, favoriteId);
        else next.delete(eventId);
        return next;
      });
      toast.success(favoriteId ? "Uloženo do oblíbených" : "Odebráno z oblíbených");
    },
    onError: (error, _vars, context) => {
      client.setQueryData(key, context?.previous ?? EMPTY);
      toast.error(
        error instanceof PayloadApiError && error.status < 500
          ? error.message
          : "Oblíbené se nepodařilo uložit. Zkuste to prosím znovu.",
      );
    },
    onSettled: () => {
      if (userId) client.invalidateQueries({ queryKey: queryKeys.favorites.list(userId) });
    },
  });

  const isFavorite = useCallback((eventId: string) => ids.has(eventId), [ids]);

  const toggle = useCallback(
    (eventId: string) => {
      const favoriteId = ids.get(eventId);
      // A save still in flight has no id to delete yet — ignore the second tap.
      if (favoriteId === "pending") return;
      mutation.mutate({ eventId, favoriteId });
    },
    [ids, mutation],
  );

  return { enabled: !!userId, isFavorite, toggle, count: ids.size };
}
