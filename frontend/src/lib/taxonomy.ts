import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Subcategory = { id: number; name: string; count: number };
export type Category = { id: number; name: string; count: number; subcategories: Subcategory[] };
export type Room = { id: number; name: string; count: number };
export type Taxonomy = { categories: Category[]; rooms: Room[] };

export const taxonomyQuery = queryOptions({
  queryKey: ["taxonomy"],
  queryFn: () => api<Taxonomy>("/taxonomy"),
});

export const categorizePending = () =>
  api<{ categorized: number; attempted: number }>("/items/categorize-pending", { method: "POST" });

/** Resolve an item's category_id (top-level or subcategory) to names. */
export function categoryPath(
  tax: Taxonomy | undefined,
  categoryId: number | null,
): { top: Category; sub: Subcategory | null } | null {
  if (!tax || categoryId == null) return null;
  for (const top of tax.categories) {
    if (top.id === categoryId) return { top, sub: null };
    const sub = top.subcategories.find((s) => s.id === categoryId);
    if (sub) return { top, sub };
  }
  return null;
}

export const roomName = (tax: Taxonomy | undefined, roomId: number | null) =>
  tax?.rooms.find((r) => r.id === roomId)?.name ?? null;

type ChangeOut = { taxonomy: Taxonomy; merged_into: string | null };
const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });

export const changeCategory = (id: number, change: { name?: string; parent_id?: number }) =>
  api<ChangeOut>(`/taxonomy/categories/${id}`, json("PATCH", change));

export const mergeCategory = (id: number, intoId: number) =>
  api<ChangeOut>(`/taxonomy/categories/${id}/merge`, json("POST", { into_id: intoId }));

export const addRoom = (name: string) => api<Taxonomy>("/taxonomy/rooms", json("POST", { name }));
export const renameRoom = (id: number, name: string) =>
  api<Taxonomy>(`/taxonomy/rooms/${id}`, json("PATCH", { name }));
export const deleteRoom = (id: number) =>
  api<Taxonomy>(`/taxonomy/rooms/${id}`, { method: "DELETE" });
export const reorderRooms = (ids: number[]) =>
  api<Taxonomy>("/taxonomy/rooms/order", json("PUT", { ids }));
