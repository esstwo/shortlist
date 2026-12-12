import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Item } from "@/lib/items";

export type TakeBody = { summary: string; per_item: { id: number; best_if: string }[] };
export type Take = {
  take: TakeBody | null;
  /** Something Claude saw (price, details, a note, a heart, a status) changed since. */
  stale: boolean;
  created_by: string | null;
  created_at: string | null;
};

export const takeQuery = (items: Item[]) =>
  queryOptions({
    queryKey: [
      "take",
      items
        .map((i) => i.id)
        .sort((a, b) => a - b)
        .join(","),
    ],
    queryFn: () => api<Take>(`/compare/take?ids=${items.map((i) => i.id).join(",")}`),
    // Re-checked after every confirmed change (see the MutationCache in router.tsx).
    staleTime: 60_000,
  });

export const makeTake = (ids: number[]) =>
  api<Take>("/compare/take", { method: "POST", body: JSON.stringify({ ids }) });
