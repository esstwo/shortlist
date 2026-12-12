import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Item } from "@/lib/items";
import { makeTake, takeQuery, type Take } from "@/lib/takes";

/** Claude's short take on the items being compared. Asked for automatically the first time
 * a set is compared; after that the saved one shows, marked "Out of date" if needed. */
export function useTake(items: Item[]) {
  const queryClient = useQueryClient();
  const query = takeQuery(items);
  const saved = useQuery({ ...query, enabled: items.length >= 2 });
  const ask = useMutation({
    mutationFn: () => makeTake(items.map((i) => i.id)),
    onSuccess: (take) => queryClient.setQueryData<Take>(query.queryKey, take),
  });
  // First time this set is compared: ask once, automatically.
  const asked = useRef<string | null>(null);
  const setKey = query.queryKey[1];
  useEffect(() => {
    if (saved.data && !saved.data.take && asked.current !== setKey && !ask.isPending) {
      asked.current = setKey;
      ask.mutate();
    }
  }, [saved.data, setKey, ask]);
  return { saved, ask };
}

/** The "Best if…" line for one item, shown under its column. */
export function bestIf(take: ReturnType<typeof useTake>, id: number): string | null {
  if (take.ask.isPending) return null;
  return take.saved.data?.take?.per_item.find((p) => p.id === id)?.best_if ?? null;
}
