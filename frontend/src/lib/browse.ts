import type { Taxonomy } from "@/lib/taxonomy";

export type BrowseSearch = {
  by?: "category" | "room";
  cat?: number;
  sub?: number;
  room?: number;
};

/** 0 = the "not sorted yet" / "no room" bucket. */
export const NONE = 0;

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
  totals: { all: number; uncategorized: number; noRoom: number },
): { top: Entry[]; sub: Entry[] } {
  const by = search.by ?? "category";
  const all: Entry = {
    key: "all",
    label: "All items",
    count: totals.all,
    search: { by },
    active: by === "category" ? search.cat === undefined : search.room === undefined,
  };
  if (!tax) return { top: [all], sub: [] };

  if (by === "room") {
    const rooms = tax.rooms
      .filter((r) => r.count > 0)
      .map((r) => ({
        key: `room-${r.id}`,
        label: r.name,
        count: r.count,
        search: { by, room: r.id },
        active: search.room === r.id,
      }));
    const none =
      totals.noRoom > 0
        ? [
            {
              key: "room-none",
              label: "No room",
              count: totals.noRoom,
              search: { by, room: NONE },
              active: search.room === NONE,
            },
          ]
        : [];
    return { top: [all, ...rooms, ...none], sub: [] };
  }

  const cats = tax.categories
    .filter((c) => c.count > 0)
    .map((c) => ({
      key: `cat-${c.id}`,
      label: c.name,
      count: c.count,
      search: { by, cat: c.id },
      active: search.cat === c.id,
    }));
  const none =
    totals.uncategorized > 0
      ? [
          {
            key: "cat-none",
            label: "Not sorted yet",
            count: totals.uncategorized,
            search: { by, cat: NONE },
            active: search.cat === NONE,
          },
        ]
      : [];
  const selected = tax.categories.find((c) => c.id === search.cat);
  const sub = selected
    ? selected.subcategories
        .filter((s) => s.count > 0)
        .map((s) => ({
          key: `sub-${s.id}`,
          label: s.name,
          count: s.count,
          search: { by, cat: selected.id, sub: s.id },
          active: search.sub === s.id,
        }))
    : [];
  return { top: [all, ...cats, ...none], sub };
}
