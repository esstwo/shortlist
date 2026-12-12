import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Check, ChevronDown, ExternalLink, Loader2, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { HeartButton } from "@/components/items/heart-button";
import { ItemDialog } from "@/components/items/item-dialog";
import { NotesThread } from "@/components/items/notes-thread";
import { PersonAvatar } from "@/components/person-avatar";
import { ProductImage } from "@/components/items/product-image";
import { TakeCard } from "@/components/compare/take-card";
import { bestIf, useTake } from "@/lib/use-take";
import {
  formatPrice,
  hostOf,
  itemsQuery,
  refetchItem,
  STATUS,
  STATUS_ORDER,
  updateItem,
  type Item,
  type ItemStatus,
} from "@/lib/items";
import { footprint, formatDims, formatRating, hasSpecs } from "@/lib/specs";
import { cn } from "@/lib/utils";

const MAX = 4;

export const Route = createFileRoute("/_app/compare")({
  validateSearch: (s: Record<string, unknown>): { ids: string } => ({
    ids: typeof s.ids === "string" || typeof s.ids === "number" ? String(s.ids) : "",
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(itemsQuery),
  component: ComparePage,
});

const parseIds = (ids: string) =>
  [
    ...new Set(
      ids
        .split(",")
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0),
    ),
  ].slice(0, MAX);

type Badge = "Cheapest" | "Smallest" | "Largest" | "Best rated";

/** Which items earn a highlight. Only meaningful with 2+ comparable values that differ. */
function winners(
  items: Item[],
  value: (i: Item) => number | null,
  pick: "min" | "max",
): Set<number> {
  const vals = items.map((i) => [i.id, value(i)] as const).filter(([, v]) => v != null) as [
    number,
    number,
  ][];
  if (vals.length < 2) return new Set();
  const nums = vals.map(([, v]) => v);
  const target = pick === "min" ? Math.min(...nums) : Math.max(...nums);
  if (Math.min(...nums) === Math.max(...nums)) return new Set();
  return new Set(vals.filter(([, v]) => v === target).map(([id]) => id));
}

type SpecRow = { label: string; values: (string | null)[]; badges?: (Badge | null)[] };

function specRows(items: Item[]): SpecRow[] {
  const smallest = winners(items, (i) => footprint(i.specs), "min");
  const largest = winners(items, (i) => footprint(i.specs), "max");
  // Rating ties go to the one with more reviews.
  const best = winners(
    items,
    (i) => (i.specs?.rating != null ? i.specs.rating * 1e7 + (i.specs.review_count ?? 0) : null),
    "max",
  );
  // Type-specific measurements, matched by label (Claude reuses labels across a type).
  const extraLabels: string[] = [];
  for (const i of items)
    for (const e of i.specs?.extras ?? [])
      if (!extraLabels.some((l) => l.toLowerCase() === e.label.toLowerCase()))
        extraLabels.push(e.label);

  return [
    {
      label: "Size",
      values: items.map((i) => formatDims(i.specs)),
      badges: items.map((i) =>
        smallest.has(i.id) ? "Smallest" : largest.has(i.id) ? "Largest" : null,
      ),
    },
    ...extraLabels.map((label) => ({
      label,
      values: items.map(
        (i) =>
          i.specs?.extras.find((e) => e.label.toLowerCase() === label.toLowerCase())?.value ?? null,
      ),
    })),
    { label: "Material", values: items.map((i) => i.specs?.material ?? null) },
    { label: "Color", values: items.map((i) => i.specs?.color ?? null) },
    {
      label: "Rating",
      values: items.map((i) => formatRating(i.specs)),
      badges: items.map((i) => (best.has(i.id) ? "Best rated" : null)),
    },
  ].filter((r) => r.values.some(Boolean));
}

const sameForAll = (r: SpecRow) =>
  r.values.length > 1 && r.values.every((v) => v && v.toLowerCase() === r.values[0]!.toLowerCase());

function ComparePage() {
  const { me } = Route.useRouteContext();
  const { ids } = Route.useSearch();
  const navigate = useNavigate();
  const { data: all = [] } = useQuery(itemsQuery);
  const [openId, setOpenId] = useState<number | null>(null);
  const [showSame, setShowSame] = useState(false);

  const items = parseIds(ids)
    .map((id) => all.find((i) => i.id === id))
    .filter((i): i is Item => !!i);
  const take = useTake(items);
  const without = (id: number) =>
    navigate({
      to: "/compare",
      search: {
        ids: items
          .filter((i) => i.id !== id)
          .map((i) => i.id)
          .join(","),
      },
      replace: true,
    });

  if (items.length === 0)
    return (
      <main className="mx-auto max-w-xl space-y-4 px-4 py-16 text-center">
        <p className="text-muted-foreground">Nothing to compare. Pick 2 to 4 items first.</p>
        <Button asChild variant="outline">
          <Link to="/">Back to the list</Link>
        </Button>
      </main>
    );

  const cheapest = winners(items, (i) => i.price, "min");
  const rows = specRows(items);
  const differing = rows.filter((r) => !sameForAll(r));
  const same = rows.filter(sameForAll);
  const missingSpecs = items.some((i) => !hasSpecs(i.specs));

  return (
    <main className="mx-auto max-w-7xl px-4 pt-5 pb-16">
      <div className="mb-4 flex items-center gap-3">
        <Button variant="ghost" size="sm" onClick={() => window.history.back()}>
          <ArrowLeft className="size-4" /> Back
        </Button>
        <h1 className="text-xl font-semibold tracking-tight">Comparing {items.length}</h1>
      </div>

      {items.length >= 2 && <TakeCard take={take} />}

      {/* Phone: label column + 2 items in view, swipe for the rest. Laptop: all 4. */}
      <div className="snap-x snap-mandatory overflow-x-auto pb-2 [scroll-padding-left:var(--label)] [--col:calc((100vw-8rem)/2)] [--label:5.5rem] sm:[--col:13rem] sm:[--label:8rem]">
        <div
          className="grid text-sm"
          style={{
            gridTemplateColumns: `var(--label) repeat(${items.length}, minmax(var(--col), 17rem))`,
          }}
        >
          {/* Header: photo, store, name */}
          <Label />
          {items.map((i) => (
            <div key={i.id} className="snap-start space-y-2 px-2 pb-3">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setOpenId(i.id)}
                  className="block w-full"
                  aria-label={`Open ${i.title ?? "item"}`}
                >
                  <ProductImage
                    src={i.image_url}
                    alt={i.title ?? ""}
                    className="aspect-square w-full rounded-lg border"
                  />
                </button>
                {items.length > 1 && (
                  <button
                    type="button"
                    onClick={() => without(i.id)}
                    aria-label={`Remove ${i.title ?? "item"} from the comparison`}
                    className="absolute top-1.5 right-1.5 flex size-7 items-center justify-center rounded-full bg-white/90 shadow-sm hover:bg-white"
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>
              <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {i.store ?? hostOf(i.url)}
              </p>
              <button
                type="button"
                onClick={() => setOpenId(i.id)}
                className="line-clamp-3 text-left leading-snug font-medium hover:underline"
              >
                {i.title ?? hostOf(i.url)}
              </button>
              <a
                href={i.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                Open on store <ExternalLink className="size-3" />
              </a>
            </div>
          ))}

          {items.some((i) => bestIf(take, i.id)) && (
            <Row label="Best if">
              {items.map((i) => (
                <Cell key={i.id}>
                  <span className="text-muted-foreground italic">
                    {bestIf(take, i.id)?.replace(/^Best if\s*/i, "") ?? ""}
                  </span>
                </Cell>
              ))}
            </Row>
          )}

          <Row label="Price">
            {items.map((i) => (
              <Cell key={i.id} badge={cheapest.has(i.id) ? "Cheapest" : null}>
                <span className="text-base font-semibold">
                  {formatPrice(i.price, i.currency) ?? <Missing />}
                </span>
              </Cell>
            ))}
          </Row>

          <Row label="Hearts">
            {items.map((i) => (
              <Cell key={i.id}>
                <div className="flex items-center gap-1.5">
                  <HeartButton item={i} me={me.person} className="border" />
                  {i.votes
                    .filter((p) => p !== me.person)
                    .map((p) => (
                      <span key={p} title={`${p} likes this`}>
                        <PersonAvatar
                          person={p}
                          people={me.people}
                          className="size-6 text-[10px]"
                        />
                      </span>
                    ))}
                </div>
              </Cell>
            ))}
          </Row>

          <Row label="Status">
            {items.map((i) => (
              <Cell key={i.id}>
                <StatusCell item={i} />
              </Cell>
            ))}
          </Row>

          {missingSpecs && (
            <Row label="Details">
              {items.map((i) => (
                <Cell key={i.id}>
                  {hasSpecs(i.specs) ? <Missing text="" /> : <RefreshCell item={i} />}
                </Cell>
              ))}
            </Row>
          )}

          {differing.map((r) => (
            <SpecRowView key={r.label} row={r} />
          ))}

          {same.length > 0 && (
            <>
              <div className="sticky left-0 z-10 col-span-full border-t bg-background py-2">
                <button
                  type="button"
                  onClick={() => setShowSame((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                  aria-expanded={showSame}
                >
                  <ChevronDown className={cn("size-4 transition", showSame && "rotate-180")} />
                  Same for all ({same.length})
                </button>
              </div>
              {showSame && same.map((r) => <SpecRowView key={r.label} row={r} />)}
            </>
          )}

          <Row label="Notes">
            {items.map((i) => (
              <div
                key={i.id}
                className="border-t px-2 py-1 [&_h3]:hidden [&>section]:border-t-0 [&>section]:pt-2"
              >
                <NotesThread item={i} me={me.person} people={me.people} />
              </div>
            ))}
          </Row>
        </div>
      </div>

      <ItemDialog
        item={all.find((i) => i.id === openId) ?? null}
        me={me.person}
        people={me.people}
        onClose={() => setOpenId(null)}
      />
    </main>
  );
}

function Label({ children }: { children?: React.ReactNode }) {
  return (
    <div className="sticky left-0 z-10 border-t bg-background py-2.5 pr-2 text-xs font-medium text-muted-foreground first:border-t-0">
      {children}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <Label>{label}</Label>
      {children}
    </>
  );
}

function Cell({ children, badge }: { children: React.ReactNode; badge?: Badge | null }) {
  return (
    <div className="space-y-1 border-t px-2 py-2.5">
      <div className="break-words">{children}</div>
      {badge && (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
          <Check className="size-3" /> {badge}
        </span>
      )}
    </div>
  );
}

function SpecRowView({ row }: { row: SpecRow }) {
  return (
    <Row label={row.label}>
      {row.values.map((v, idx) => (
        <Cell key={idx} badge={row.badges?.[idx]}>
          {v ?? <Missing />}
        </Cell>
      ))}
    </Row>
  );
}

function Missing({ text = "—" }: { text?: string }) {
  return <span className="text-muted-foreground">{text}</span>;
}

function useReplaceItem() {
  const queryClient = useQueryClient();
  return (updated: Item) =>
    queryClient.setQueryData<Item[]>(itemsQuery.queryKey, (old) =>
      old?.map((i) => (i.id === updated.id ? updated : i)),
    );
}

function StatusCell({ item }: { item: Item }) {
  const replace = useReplaceItem();
  const setStatus = useMutation({
    mutationFn: (status: ItemStatus) => updateItem(item.id, { status }),
    onMutate: (status) => replace({ ...item, status }),
    onSuccess: (updated, status) => {
      replace(updated);
      if (status === "shortlisted") toast.success("Shortlisted");
    },
    onError: () => {
      replace(item);
      toast.error("Couldn't change the status");
    },
  });
  const picked = item.status === "shortlisted" || item.status === "purchased";
  return (
    <div className="space-y-2">
      <select
        aria-label="Status"
        value={item.status}
        onChange={(e) => setStatus.mutate(e.target.value as ItemStatus)}
        className="h-8 w-full rounded-md border bg-card px-2 text-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        {STATUS_ORDER.map((s) => (
          <option key={s} value={s}>
            {STATUS[s].label}
          </option>
        ))}
      </select>
      {!picked && (
        <Button size="sm" className="w-full" onClick={() => setStatus.mutate("shortlisted")}>
          Pick this one
        </Button>
      )}
    </div>
  );
}

function RefreshCell({ item }: { item: Item }) {
  const replace = useReplaceItem();
  const refresh = useMutation({
    mutationFn: () => refetchItem(item.id),
    onSuccess: (updated) => {
      replace(updated);
      if (!hasSpecs(updated.specs))
        toast.message(
          `${updated.store ?? "The store"} doesn't list size or materials for this one`,
        );
    },
    onError: () => toast.error("Couldn't reach the store"),
  });
  if (item.specs_pending) return <Missing text="Reading details…" />;
  return (
    <div className="space-y-1">
      <Missing text={item.specs ? "Store lists none" : "Not read yet"} />
      <Button
        size="sm"
        variant="outline"
        className="w-full"
        disabled={refresh.isPending}
        onClick={() => refresh.mutate()}
      >
        {refresh.isPending ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <RefreshCw className="size-4" />
        )}
        Refresh
      </Button>
    </div>
  );
}
