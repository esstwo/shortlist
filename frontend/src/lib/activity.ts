import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type ActivityEvent = {
  kind: "added" | "hearted" | "note" | "status";
  person: string;
  item_id: number;
  at: string;
  status: "shortlisted" | "purchased" | "rejected" | null;
  /** The note, for notes. */
  detail: string | null;
  title: string | null;
  image_url: string | null;
  /** Subcategory, e.g. "Couch". */
  type: string | null;
};

export type Activity = {
  as_of: string;
  since: string;
  events: ActivityEvent[];
  new_item_ids: number[];
};

export const activityQuery = queryOptions({
  queryKey: ["activity"],
  queryFn: () => api<Activity>("/activity"),
  refetchInterval: 5 * 60_000,
  refetchOnWindowFocus: true, // coming back to the app is when news matters
});

export const markActivitySeen = (as_of: string) =>
  api<void>("/activity/seen", { method: "POST", body: JSON.stringify({ as_of }) });

export const markItemSeen = (id: number) => api<void>(`/items/${id}/seen`, { method: "POST" });

/** A name short enough for a sentence: "Elvie 75in Deep Seat…". */
function shortTitle(title: string | null): string {
  if (!title) return "an item";
  if (title.length <= 28) return title;
  const cut = title.slice(0, 28);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 12 ? cut.lastIndexOf(" ") : 28).trimEnd()}…`;
}

/** "the rug" for one item, "3 items" for several. Uses the item's name instead when the
 * type wouldn't say which one (two couches in the same update). */
function things(
  events: ActivityEvent[],
  all: ActivityEvent[],
  article: "the" | "a" = "the",
): string {
  const ids = [...new Set(events.map((e) => e.item_id))];
  if (ids.length > 1) return `${ids.length} items`;
  const e = events[0];
  const ambiguous = all.some((o) => o.type === e.type && o.item_id !== e.item_id);
  if (e.type && (article === "a" || !ambiguous)) {
    const type = e.type.toLowerCase();
    return `${article === "a" && /^[aeiou]/.test(type) ? "an" : article} ${type}`;
  }
  return shortTitle(e.title);
}

const STATUS_VERB = {
  shortlisted: (x: string) => `shortlisted ${x}`,
  purchased: (x: string) => `marked ${x} bought`,
  rejected: (x: string) => `ruled out ${x}`,
};

function joinPhrases(phrases: string[]): string {
  const shown = phrases.length > 3 ? [...phrases.slice(0, 3), "more"] : phrases;
  if (shown.length === 1) return shown[0];
  return `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}

/** One sentence per person, e.g. "added 3 items, hearted the rug and left a note on the sofa". */
export function summarize(events: ActivityEvent[]): { person: string; text: string }[] {
  const byPerson = new Map<string, ActivityEvent[]>();
  for (const e of events) byPerson.set(e.person, [...(byPerson.get(e.person) ?? []), e]);
  return [...byPerson].map(([person, evs]) => {
    const of = (k: ActivityEvent["kind"]) => evs.filter((e) => e.kind === k);
    const phrases: string[] = [];
    const added = of("added");
    if (added.length) {
      phrases.push(`added ${things(added, evs, "a")}`);
    }
    const hearted = of("hearted");
    if (hearted.length) phrases.push(`hearted ${things(hearted, evs)}`);
    const notes = of("note");
    if (notes.length) {
      const n = new Set(notes.map((e) => e.item_id)).size;
      phrases.push(n > 1 ? `left notes on ${n} items` : `left a note on ${things(notes, evs)}`);
    }
    for (const s of ["shortlisted", "purchased", "rejected"] as const) {
      const changed = of("status").filter((e) => e.status === s);
      if (changed.length) phrases.push(STATUS_VERB[s](things(changed, evs)));
    }
    return { person, text: joinPhrases(phrases) };
  });
}

export function describe(e: ActivityEvent): string {
  switch (e.kind) {
    case "added":
      return "added";
    case "hearted":
      return "hearted";
    case "note":
      return "left a note on";
    case "status":
      return e.status === "purchased"
        ? "marked bought"
        : e.status === "rejected"
          ? "ruled out"
          : "shortlisted";
  }
}

export function timeAgo(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}
