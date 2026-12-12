import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink, Loader2, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ProductImage } from "@/components/items/product-image";
import { HeartButton } from "@/components/items/heart-button";
import { NotesThread } from "@/components/items/notes-thread";
import { SpecsSection } from "@/components/items/specs-section";
import { hasSpecs } from "@/lib/specs";
import { PersonAvatar } from "@/components/person-avatar";
import { cn } from "@/lib/utils";
import { ApiError } from "@/lib/api";
import {
  deleteItem,
  hostOf,
  itemsQuery,
  needsDetails,
  refetchItem,
  STATUS,
  STATUS_ORDER,
  updateItem,
  type Item,
  type ItemStatus,
} from "@/lib/items";
import { categoryPath, taxonomyQuery, type Taxonomy } from "@/lib/taxonomy";
import { activityQuery, markItemSeen, type Activity } from "@/lib/activity";

type Draft = {
  title: string;
  price: string;
  image_url: string;
  store: string;
  category: string;
  subcategory: string;
  room_id: string;
};

const toDraft = (item: Item, tax: Taxonomy | undefined): Draft => {
  const path = categoryPath(tax, item.category_id);
  return {
    title: item.title ?? "",
    price: item.price != null ? String(item.price) : "",
    image_url: item.image_url ?? "",
    store: item.store ?? "",
    category: path?.top.name ?? "",
    subcategory: path?.sub?.name ?? "",
    room_id: item.room_id != null ? String(item.room_id) : "",
  };
};

export function ItemDialog({
  item,
  me,
  people,
  onClose,
}: {
  item: Item | null;
  me: string;
  people: string[];
  onClose: () => void;
}) {
  // Bumped after "Try again" so the form re-reads the fetched details (status changes
  // and hearts must not reset what someone is typing).
  const [version, setVersion] = useState(0);
  // Opening an item clears its "new" dot.
  const queryClient = useQueryClient();
  const itemId = item?.id;
  useEffect(() => {
    if (itemId === undefined) return;
    const activity = queryClient.getQueryData<Activity>(activityQuery.queryKey);
    if (!activity?.new_item_ids.includes(itemId)) return;
    queryClient.setQueryData<Activity>(activityQuery.queryKey, (a) =>
      a ? { ...a, new_item_ids: a.new_item_ids.filter((id) => id !== itemId) } : a,
    );
    markItemSeen(itemId).catch(() => undefined);
  }, [itemId, queryClient]);
  return (
    <Dialog open={item !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        {item && (
          <ItemEditor
            key={`${item.id}-${version}`}
            item={item}
            me={me}
            people={people}
            onClose={onClose}
            onRefetched={() => setVersion((v) => v + 1)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ItemEditor({
  item,
  me,
  people,
  onClose,
  onRefetched,
}: {
  item: Item;
  me: string;
  people: string[];
  onClose: () => void;
  onRefetched: () => void;
}) {
  const queryClient = useQueryClient();
  const { data: tax } = useQuery(taxonomyQuery);
  const [initial] = useState<Draft>(() => toDraft(item, tax));
  const [draft, setDraft] = useState<Draft>(initial);
  const subOptions =
    tax?.categories.find((c) => c.name.toLowerCase() === draft.category.trim().toLowerCase())
      ?.subcategories ?? [];
  const [confirmDelete, setConfirmDelete] = useState(false);

  const replaceInCache = (updated: Item) =>
    queryClient.setQueryData<Item[]>(itemsQuery.queryKey, (old) =>
      old?.map((i) => (i.id === updated.id ? updated : i)),
    );

  const save = useMutation({
    mutationFn: () => {
      const price = draft.price.trim() === "" ? null : Number(draft.price.replace(/[$,\s]/g, ""));
      if (price !== null && (Number.isNaN(price) || price < 0)) {
        throw new ApiError(422, "Price should be a number, like 349.99");
      }
      const filingChanged =
        draft.category.trim() !== initial.category ||
        draft.subcategory.trim() !== initial.subcategory ||
        draft.room_id !== initial.room_id;
      return updateItem(item.id, {
        title: draft.title.trim() || null,
        price,
        image_url: draft.image_url.trim() || null,
        store: draft.store.trim() || null,
        ...(filingChanged && {
          category: draft.category.trim() || null,
          subcategory: draft.subcategory.trim() || null,
          room_id: draft.room_id ? Number(draft.room_id) : null,
        }),
      });
    },
    onSuccess: (updated) => {
      replaceInCache(updated);
      queryClient.invalidateQueries({ queryKey: taxonomyQuery.queryKey });
      toast.success("Saved");
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't save"),
  });

  const refetch = useMutation({
    mutationFn: () => refetchItem(item.id),
    onSuccess: (updated) => {
      replaceInCache(updated);
      onRefetched();
      if (updated.fetch_status !== "ok")
        toast.message("The store still isn't sharing everything. Fill in the rest below.");
      else if (!hasSpecs(updated.specs))
        toast.message("Got what the store shares; it doesn't list size or materials.");
      else toast.success("Got the details");
    },
    onError: () => toast.error("Couldn't reach the store"),
  });

  const setStatus = useMutation({
    mutationFn: (status: ItemStatus) => updateItem(item.id, { status }),
    onMutate: (status) => replaceInCache({ ...item, status }),
    onSuccess: (updated) => replaceInCache(updated),
    onError: () => {
      replaceInCache(item);
      toast.error("Couldn't change the status");
    },
  });

  const remove = useMutation({
    mutationFn: () => deleteItem(item.id),
    onSuccess: () => {
      queryClient.setQueryData<Item[]>(itemsQuery.queryKey, (old) =>
        old?.filter((i) => i.id !== item.id),
      );
      queryClient.invalidateQueries({ queryKey: taxonomyQuery.queryKey });
      toast.success("Removed");
      onClose();
    },
    onError: () => toast.error("Couldn't remove it"),
  });

  const set = (key: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setDraft((d) => ({ ...d, [key]: e.target.value }));

  return (
    <>
      <DialogHeader>
        <DialogTitle className="pr-6 leading-snug">{item.title ?? hostOf(item.url)}</DialogTitle>
        <DialogDescription>
          Added by {item.added_by} ·{" "}
          {new Date(item.created_at).toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
          })}
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          className="grid grid-cols-4 rounded-lg border bg-muted p-0.5 text-xs sm:inline-flex sm:text-sm"
          role="radiogroup"
          aria-label="Status"
        >
          {STATUS_ORDER.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={item.status === s}
              onClick={() => item.status !== s && setStatus.mutate(s)}
              className={cn(
                "rounded-md px-1 py-1.5 font-medium whitespace-nowrap transition sm:px-2.5 sm:py-1",
                item.status === s
                  ? cn(STATUS[s].badge, "shadow-xs")
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {STATUS[s].label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {item.votes
            .filter((p) => p !== me)
            .map((p) => (
              <span key={p} className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <PersonAvatar person={p} people={people} className="size-6 text-[10px]" />
                likes this
              </span>
            ))}
          <HeartButton item={item} me={me} showLabel />
        </div>
      </div>

      {needsDetails(item) && (
        <div className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between">
          <span>
            {item.store ?? hostOf(item.url)} didn't share all the details. On a computer, open the
            product and click your{" "}
            <Link to="/save-button" className="font-medium underline">
              Save to Shortlist button
            </Link>
            , or fill them in below.
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => refetch.mutate()}
            disabled={refetch.isPending}
            className="shrink-0 bg-white"
          >
            {refetch.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <RefreshCw className="size-4" />
            )}
            Try again
          </Button>
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-[200px_1fr]">
        {/* Phone: a thumbnail beside the store link, so the fields aren't pushed off screen. */}
        <div className="flex items-end gap-3 sm:block sm:space-y-2">
          <ProductImage
            src={draft.image_url || null}
            alt={draft.title}
            className="aspect-square w-28 shrink-0 rounded-lg border sm:w-full"
          />
          <Button asChild variant="outline" className="min-w-0 flex-1 sm:w-full">
            <a href={item.url} target="_blank" rel="noopener noreferrer">
              Open on {item.store ?? hostOf(item.url)} <ExternalLink className="size-4" />
            </a>
          </Button>
        </div>

        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="title">Name</Label>
            <Input id="title" value={draft.title} onChange={set("title")} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="price">Price ($)</Label>
              <Input
                id="price"
                inputMode="decimal"
                placeholder="349.99"
                value={draft.price}
                onChange={set("price")}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="store">Store</Label>
              <Input id="store" value={draft.store} onChange={set("store")} />
            </div>
          </div>
          <fieldset className="space-y-2 rounded-lg border p-3">
            <legend className="flex items-center gap-1.5 px-1 text-sm font-medium">
              Filed under
              {item.categorized_by === "ai" && (
                <span className="inline-flex items-center gap-1 text-xs font-normal text-muted-foreground">
                  <Sparkles className="size-3" /> sorted by Claude
                </span>
              )}
            </legend>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="category">Category</Label>
                <Input
                  id="category"
                  list="category-options"
                  placeholder="Furniture"
                  value={draft.category}
                  onChange={set("category")}
                />
                <datalist id="category-options">
                  {tax?.categories.map((c) => (
                    <option key={c.id} value={c.name} />
                  ))}
                </datalist>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="subcategory">Type</Label>
                <Input
                  id="subcategory"
                  list="subcategory-options"
                  placeholder="Couch"
                  value={draft.subcategory}
                  onChange={set("subcategory")}
                />
                <datalist id="subcategory-options">
                  {subOptions.map((s) => (
                    <option key={s.id} value={s.name} />
                  ))}
                </datalist>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="room">Room</Label>
              <select
                id="room"
                value={draft.room_id}
                onChange={set("room_id")}
                className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <option value="">No room</option>
                {tax?.rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
          </fieldset>
          <div className="space-y-1.5">
            <Label htmlFor="image">Image link</Label>
            <Input
              id="image"
              inputMode="url"
              placeholder="Right-click the photo on the store page → Copy image address"
              value={draft.image_url}
              onChange={set("image_url")}
            />
          </div>

          <div className="flex items-center justify-between gap-2 pt-2">
            {confirmDelete ? (
              <div className="flex items-center gap-2 text-sm">
                <span>Remove it?</span>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  onClick={() => remove.mutate()}
                  disabled={remove.isPending}
                >
                  Remove
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirmDelete(false)}
                >
                  Keep
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-muted-foreground hover:text-destructive"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="size-4" /> Remove
              </Button>
            )}
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Loader2 className="size-4 animate-spin" />} Save
            </Button>
          </div>
        </form>
      </div>

      <SpecsSection item={item} refreshing={refetch.isPending} onRefresh={() => refetch.mutate()} />

      <NotesThread item={item} me={me} people={people} />
    </>
  );
}
