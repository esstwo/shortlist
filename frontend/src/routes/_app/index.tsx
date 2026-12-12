import { useEffect, useRef, useState } from "react";
import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Columns3, Link2, ListChecks, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AddItemDialog } from "@/components/items/add-item-dialog";
import { ItemCard, ItemCardSkeleton } from "@/components/items/item-card";
import { ItemDialog } from "@/components/items/item-dialog";
import { ApiError } from "@/lib/api";
import {
  ADD_ITEM_KEY,
  addItem,
  formatPrice,
  itemsQuery,
  needsDetails,
  type Item,
} from "@/lib/items";
import { categorizePending, categoryPath, roomName, taxonomyQuery } from "@/lib/taxonomy";
import { Chips, Sidebar, ViewToggle } from "@/components/browse/browse-nav";
import { FilterBar } from "@/components/browse/filter-bar";
import {
  STATUS_FILTERS,
  filterByPlace,
  filterByStatus,
  navEntries,
  sortItems,
  type BrowseSearch,
  type SortOrder,
  type StatusFilter,
} from "@/lib/browse";
import { pickForCompare } from "@/lib/specs";
import { activityQuery } from "@/lib/activity";
import { WhatsNew } from "@/components/whats-new";

const MAX_COMPARE = 4;

const num = (v: unknown) =>
  v === undefined || v === "" || Number.isNaN(Number(v)) ? undefined : Number(v);

export const Route = createFileRoute("/_app/")({
  validateSearch: (s: Record<string, unknown>): BrowseSearch => ({
    by: s.by === "room" ? "room" : s.by === "category" ? "category" : undefined,
    cat: num(s.cat),
    sub: num(s.sub),
    room: num(s.room),
    status: STATUS_FILTERS.some((f) => f.value === s.status && s.status !== "active")
      ? (s.status as StatusFilter)
      : undefined,
    liked: s.liked === true || s.liked === "true" ? true : undefined,
    sort: s.sort === "price-asc" || s.sort === "price-desc" ? (s.sort as SortOrder) : undefined,
  }),
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(itemsQuery),
      context.queryClient.ensureQueryData(taxonomyQuery),
    ]),
  component: Home,
});

function Home() {
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const by = search.by ?? "category";
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const items = useQuery(itemsQuery);
  const { data: tax } = useQuery(taxonomyQuery);
  const { data: activity } = useQuery(activityQuery);
  const newIds = new Set(activity?.new_item_ids ?? []);
  const [addOpen, setAddOpen] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const openItem = items.data?.find((i) => i.id === openId) ?? null;
  // Choosing items to compare: null = not choosing.
  const [picked, setPicked] = useState<number[] | null>(null);
  const togglePick = (id: number) =>
    setPicked((p) => {
      if (!p) return p;
      if (p.includes(id)) return p.filter((x) => x !== id);
      if (p.length >= MAX_COMPARE) {
        toast.message(`Up to ${MAX_COMPARE} at a time`);
        return p;
      }
      return [...p, id];
    });
  const compare = (ids: number[]) => navigate({ to: "/compare", search: { ids: ids.join(",") } });

  const add = useMutation({
    mutationKey: ADD_ITEM_KEY,
    mutationFn: addItem,
    onSuccess: (item) => {
      queryClient.setQueryData<Item[]>(itemsQuery.queryKey, (old) => [item, ...(old ?? [])]);
      queryClient.invalidateQueries({ queryKey: taxonomyQuery.queryKey });
      if (needsDetails(item)) {
        toast.message(`Added, but ${item.store ?? "the store"} didn't share everything`, {
          action: { label: "Fill in", onClick: () => setOpenId(item.id) },
        });
      } else {
        toast.success("Added");
      }
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409 && e.detail) {
        const id = Number(e.detail.item_id);
        toast.message("That's already on the list", {
          description: typeof e.detail.title === "string" ? e.detail.title : undefined,
          action: { label: "Show", onClick: () => setOpenId(id) },
        });
      } else {
        toast.error(e instanceof ApiError ? e.message : "Couldn't add that link");
      }
    },
  });
  const pendingUrls = useMutationState({
    filters: { mutationKey: ADD_ITEM_KEY, status: "pending" },
    select: (m) => m.state.variables as string,
  });

  // Paste a link anywhere on the page (outside a text field) to add it straight away.
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable=true]") || addOpen || openId) return;
      const text = e.clipboardData?.getData("text") ?? "";
      if (/https?:\/\//i.test(text)) {
        e.preventDefault();
        add.mutate(text);
      }
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [add, addOpen, openId]);

  // Sort anything that slipped through unsorted (Claude hiccup, or added before sorting existed).
  const triedPending = useRef(false);
  useEffect(() => {
    const needsClaude = (i: Item) => (i.title && !i.categorized_by) || i.specs_pending;
    if (triedPending.current || !items.data?.some(needsClaude)) return;
    triedPending.current = true;
    categorizePending()
      .then(({ categorized }) => {
        if (categorized > 0) {
          queryClient.invalidateQueries({ queryKey: itemsQuery.queryKey });
          queryClient.invalidateQueries({ queryKey: taxonomyQuery.queryKey });
        }
      })
      .catch(() => undefined);
  }, [items.data, queryClient]);

  const all = items.data ?? [];
  const visible = filterByStatus(all, search, me.people);
  const nav = navEntries(tax, search, visible);
  const list = sortItems(filterByPlace(visible, { ...search, by }, tax), search.sort);
  const total = list.reduce(
    (t, i) => (i.price == null ? t : { sum: t.sum + i.price, priced: t.priced + 1 }),
    { sum: 0, priced: 0 },
  );
  const heading =
    [...nav.top, ...nav.sub]
      .filter((e) => e.active)
      .map((e) => e.label)
      .at(-1) ?? "All items";
  const labelFor = (i: Item) => {
    const path = categoryPath(tax, i.category_id);
    return [path?.sub?.name ?? path?.top.name, roomName(tax, i.room_id)]
      .filter(Boolean)
      .join(" · ");
  };
  const isEmpty = all.length === 0 && pendingUrls.length === 0;

  return (
    <main className="mx-auto max-w-7xl px-4 pt-5 pb-28 sm:pb-12">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <ViewToggle by={by} search={search} />
        <Button onClick={() => setAddOpen(true)} className="hidden sm:inline-flex">
          <Plus className="size-4" /> Add link
        </Button>
      </div>

      {items.isError ? (
        <p className="text-sm text-destructive">Couldn't load items. Refresh to try again.</p>
      ) : isEmpty ? (
        <EmptyState onAdd={() => setAddOpen(true)} />
      ) : (
        <div className="lg:grid lg:grid-cols-[220px_1fr] lg:gap-8">
          <aside className="hidden lg:block">
            <Sidebar top={nav.top} sub={nav.sub} />
          </aside>
          <div className="min-w-0 space-y-4">
            <WhatsNew people={me.people} onOpen={setOpenId} />
            <div className="lg:hidden">
              <Chips top={nav.top} sub={nav.sub} />
            </div>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">{heading}</h1>
              <p className="text-sm text-muted-foreground">
                {list.length} {list.length === 1 ? "item" : "items"}
                {total.priced > 0 && (
                  <>
                    {" · "}
                    <span className="font-medium text-foreground">
                      {formatPrice(Math.round(total.sum))}
                    </span>{" "}
                    total
                    {total.priced < list.length &&
                      ` (${list.length - total.priced} without a price)`}
                  </>
                )}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {search.sub !== undefined && list.length >= 2 && !picked && (
                <Button size="sm" onClick={() => compare(pickForCompare(list).map((i) => i.id))}>
                  <Columns3 className="size-4" /> Compare {Math.min(list.length, MAX_COMPARE)}
                </Button>
              )}
              {!picked && list.length >= 2 && (
                <Button size="sm" variant="outline" onClick={() => setPicked([])}>
                  <ListChecks className="size-4" /> Select to compare
                </Button>
              )}
            </div>
            <FilterBar
              search={search}
              onSort={(sort) =>
                navigate({
                  to: "/",
                  search: { ...search, sort: sort === "new" ? undefined : sort },
                })
              }
            />
            {list.length === 0 && pendingUrls.length === 0 ? (
              <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
                {search.liked
                  ? "Nothing you've both hearted here yet."
                  : (search.status ?? "active") === "active"
                    ? "Nothing still being decided here."
                    : "Nothing here."}
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4">
                {pendingUrls.map((url, i) => (
                  <ItemCardSkeleton key={`pending-${i}-${url}`} url={url} />
                ))}
                {list.map((item) => (
                  <ItemCard
                    key={item.id}
                    item={item}
                    me={me.person}
                    people={me.people}
                    label={labelFor(item)}
                    selected={picked ? picked.includes(item.id) : undefined}
                    isNew={newIds.has(item.id)}
                    onOpen={(i) => (picked ? togglePick(i.id) : setOpenId(i.id))}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {picked && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] shadow-lg backdrop-blur">
          <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3">
            <p className="text-sm">
              <span className="font-medium">{picked.length} selected</span>
              <span className="text-muted-foreground">
                {picked.length < 2 ? " · pick 2 to 4" : ` · up to ${MAX_COMPARE}`}
              </span>
            </p>
            <div className="ml-auto flex gap-2">
              <Button variant="ghost" onClick={() => setPicked(null)}>
                <X className="size-4" /> Cancel
              </Button>
              <Button disabled={picked.length < 2} onClick={() => compare(picked)}>
                <Columns3 className="size-4" /> Compare
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Phone: thumb-reachable add button */}
      {!picked && (
        <Button
          onClick={() => setAddOpen(true)}
          size="lg"
          className="fixed right-5 bottom-[max(1.25rem,env(safe-area-inset-bottom))] h-14 rounded-full px-6 shadow-lg sm:hidden"
        >
          <Plus className="size-5" /> Add link
        </Button>
      )}

      <AddItemDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onSubmit={(url) => {
          setAddOpen(false);
          add.mutate(url);
        }}
      />
      <ItemDialog
        item={openItem}
        me={me.person}
        people={me.people}
        onClose={() => setOpenId(null)}
      />
    </main>
  );
}

function EmptyState({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-2xl border border-dashed bg-card/60 px-6 py-16 text-center">
      <div className="flex size-14 items-center justify-center rounded-full bg-accent">
        <Link2 className="size-6 text-primary" />
      </div>
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">Nothing here yet</h2>
        <p className="max-w-sm text-sm text-muted-foreground">
          Paste a link from Amazon, Wayfair, IKEA or any store. We'll grab the photo and price. On a
          computer you can also just press <kbd className="rounded border px-1">⌘V</kbd> on this
          page.
        </p>
      </div>
      <Button onClick={onAdd}>
        <Plus className="size-4" /> Add your first link
      </Button>
    </div>
  );
}
