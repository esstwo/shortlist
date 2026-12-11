import type { Item, ItemStatus } from "@/lib/items";
import { categoryPath, type Taxonomy } from "@/lib/taxonomy";

export type StatusFilter = "active" | ItemStatus | "all";
export type SortOrder = "new" | "price-asc" | "price-desc";

export type BrowseSearch = {
  by?: "category" | "room";
  cat?: number;
  sub?: number;
  room?: number;
  status?: StatusFilter;
  liked?: boolean;
  sort?: SortOrder;
};

/** 0 = the "not sorted yet" / "no room" bucket. */
export const NONE = 0;

export const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "active", label: "Still deciding" },
  { value: "shortlisted", label: "Shortlisted" },
  { value: "purchased", label: "Bought" },
  { value: "rejected", label: "Not this one" },
  { value: "all", label: "Everything" },
];

export function matchesStatus(item: Item, status: StatusFilter = "active"): boolean {
  if (status === "all") return true;
  if (status === "active") return item.status === "considering" || item.status === "shortlisted";
  return item.status === status;
}

/** Items that pass the status / hearts filters; the nav counts are computed from these. */
export function filterByStatus(items: Item[], search: BrowseSearch, people: string[]): Item[] {
  return items.filter(
    (i) =>
      matchesStatus(i, search.status) &&
      (!search.liked || people.every((p) => i.votes.includes(p))),
  );
}

export function filterByPlace(items: Item[], search: BrowseSearch, tax: Taxonomy | undefined) {
  return items.filter((i) => {
    if (search.by === "room") {
      if (search.room === undefined) return true;
      return search.room === NONE ? i.room_id == null : i.room_id === search.room;
    }
    if (search.cat === undefined) return true;
    if (search.cat === NONE) return i.category_id == null;
    const path = categoryPath(tax, i.category_id);
    if (path?.top.id !== search.cat) return false;
    return search.sub === undefined || path.sub?.id === search.sub;
  });
}

export function sortItems(items: Item[], sort: SortOrder = "new"): Item[] {
  const copy = [...items];
  if (sort === "new") return copy.sort((a, b) => b.created_at.localeCompare(a.created_at));
  const dir = sort === "price-asc" ? 1 : -1;
  // Items without a price go last either way.
  return copy.sort((a, b) =>
    a.price == null ? 1 : b.price == null ? -1 : (a.price - b.price) * dir,
  );
}

export type Entry = {
  key: string;
  label: string;
  count: number;
  search: BrowseSearch;
  active: boolean;
};

export function navEntries(
  tax: Taxonomy | undefined,
  search: BrowseSearch,
  items: Item[],
): { top: Entry[]; sub: Entry[] } {
  const by = search.by ?? "category";
  // Keep status / hearts / sort when moving between places.
  const keep: BrowseSearch = { status: search.status, liked: search.liked, sort: search.sort };
  const count = (pred: (i: Item) => boolean) => items.filter(pred).length;
  const all: Entry = {
    key: "all",
    label: "All items",
    count: items.length,
    search: { ...keep, by },
    active: by === "category" ? search.cat === undefined : search.room === undefined,
  };
  if (!tax) return { top: [all], sub: [] };

  if (by === "room") {
    const rooms = tax.rooms.map((r) => ({
      key: `room-${r.id}`,
      label: r.name,
      count: count((i) => i.room_id === r.id),
      search: { ...keep, by, room: r.id },
      active: search.room === r.id,
    }));
    const none = {
      key: "room-none",
      label: "No room",
      count: count((i) => i.room_id == null),
      search: { ...keep, by, room: NONE },
      active: search.room === NONE,
    };
    return { top: [all, ...[...rooms, none].filter((e) => e.count > 0 || e.active)], sub: [] };
  }

  const cats = tax.categories.map((c) => {
    const ids = new Set([c.id, ...c.subcategories.map((s) => s.id)]);
    return {
      key: `cat-${c.id}`,
      label: c.name,
      count: count((i) => i.category_id != null && ids.has(i.category_id)),
      search: { ...keep, by, cat: c.id },
      active: search.cat === c.id,
    };
  });
  const none = {
    key: "cat-none",
    label: "Not sorted yet",
    count: count((i) => i.category_id == null),
    search: { ...keep, by, cat: NONE },
    active: search.cat === NONE,
  };
  const selected = tax.categories.find((c) => c.id === search.cat);
  const sub = selected
    ? selected.subcategories
        .map((s) => ({
          key: `sub-${s.id}`,
          label: s.name,
          count: count((i) => i.category_id === s.id),
          search: { ...keep, by, cat: selected.id, sub: s.id },
          active: search.sub === s.id,
        }))
        .filter((e) => e.count > 0 || e.active)
    : [];
  return { top: [all, ...[...cats, none].filter((e) => e.count > 0 || e.active)], sub };
}
