import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type ItemStatus = "considering" | "shortlisted" | "purchased" | "rejected";
export type FetchStatus = "pending" | "ok" | "partial" | "blocked";

export type Item = {
  id: number;
  url: string;
  canonical_url: string;
  store: string | null;
  title: string | null;
  image_url: string | null;
  price: number | null;
  currency: string | null;
  description: string | null;
  category_id: number | null;
  room_id: number | null;
  categorized_by: "ai" | "manual" | null;
  status: ItemStatus;
  fetch_status: FetchStatus;
  added_by: string;
  created_at: string;
  updated_at: string;
};

export type ItemUpdate = Partial<{
  title: string | null;
  image_url: string | null;
  price: number | null;
  store: string | null;
  status: ItemStatus;
  category: string | null;
  subcategory: string | null;
  room_id: number | null;
}>;

export const itemsQuery = queryOptions({
  queryKey: ["items"],
  queryFn: () => api<Item[]>("/items"),
});

export const ADD_ITEM_KEY = ["addItem"] as const;

export const addItem = (url: string) =>
  api<Item>("/items", { method: "POST", body: JSON.stringify({ url }) });

export const updateItem = (id: number, changes: ItemUpdate) =>
  api<Item>(`/items/${id}`, { method: "PATCH", body: JSON.stringify(changes) });

export const refetchItem = (id: number) => api<Item>(`/items/${id}/refetch`, { method: "POST" });

export const deleteItem = (id: number) => api<void>(`/items/${id}`, { method: "DELETE" });

export function formatPrice(price: number | null, currency: string | null = "USD"): string | null {
  if (price == null) return null;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency || "USD",
    maximumFractionDigits: price % 1 === 0 ? 0 : 2,
  }).format(price);
}

/** Short display host, e.g. "a.co" or "burrow.com". */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export const needsDetails = (item: Item) =>
  item.fetch_status !== "ok" && (!item.title || !item.image_url || item.price == null);
