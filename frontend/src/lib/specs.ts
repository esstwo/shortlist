import type { Item, Specs } from "@/lib/items";

const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1).replace(/\.0$/, ""));

export const hasSpecs = (s: Specs | null | undefined): s is Specs =>
  !!s &&
  (s.width_in != null ||
    s.depth_in != null ||
    s.height_in != null ||
    !!s.material ||
    !!s.color ||
    s.rating != null ||
    s.extras.length > 0);

/** "75 W × 35 D × 32 H in", skipping sides the store didn't give. */
export function formatDims(s: Specs | null | undefined): string | null {
  if (!s) return null;
  const parts = (
    [
      [s.width_in, "W"],
      [s.depth_in, "D"],
      [s.height_in, "H"],
    ] as const
  )
    .filter(([v]) => v != null)
    .map(([v, l]) => `${n(v!)} ${l}`);
  return parts.length ? `${parts.join(" × ")} in` : null;
}

export function formatRating(s: Specs | null | undefined): string | null {
  if (s?.rating == null) return null;
  const count = s.review_count != null ? ` (${s.review_count.toLocaleString()})` : "";
  return `${n(s.rating)} ★${count}`;
}

/** Floor area in square inches, for "smallest / largest". */
export const footprint = (s: Specs | null | undefined) =>
  s?.width_in != null && s.depth_in != null ? s.width_in * s.depth_in : null;

export const emptySpecs = (): Specs => ({
  width_in: null,
  depth_in: null,
  height_in: null,
  material: null,
  color: null,
  rating: null,
  review_count: null,
  extras: [],
});

/** Up to 4 items for comparing a type: hearted or shortlisted first, then newest. */
export function pickForCompare(items: Item[], max = 4): Item[] {
  const score = (i: Item) =>
    i.votes.length * 2 + (i.status === "shortlisted" ? 3 : 0) - (i.status === "rejected" ? 10 : 0);
  return [...items]
    .sort((a, b) => score(b) - score(a) || b.created_at.localeCompare(a.created_at))
    .slice(0, max);
}

/** Label/value rows in a fixed order, skipping empty ones. */
export function specRows(s: Specs): [string, string][] {
  return [
    ["Size", formatDims(s)],
    ...s.extras.map((e) => [e.label, e.value] as const),
    ["Material", s.material],
    ["Color", s.color],
    ["Rating", formatRating(s)],
  ].filter((r): r is [string, string] => !!r[1]);
}
