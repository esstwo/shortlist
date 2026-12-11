import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink, Loader2, RefreshCw, Trash2 } from "lucide-react";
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
import { ApiError } from "@/lib/api";
import {
  deleteItem,
  hostOf,
  itemsQuery,
  needsDetails,
  refetchItem,
  updateItem,
  type Item,
} from "@/lib/items";

type Draft = { title: string; price: string; image_url: string; store: string };

const toDraft = (item: Item): Draft => ({
  title: item.title ?? "",
  price: item.price != null ? String(item.price) : "",
  image_url: item.image_url ?? "",
  store: item.store ?? "",
});

export function ItemDialog({ item, onClose }: { item: Item | null; onClose: () => void }) {
  return (
    <Dialog open={item !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        {/* Re-keyed on updated_at so the form picks up details from "Try again". */}
        {item && <ItemEditor key={`${item.id}-${item.updated_at}`} item={item} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function ItemEditor({ item, onClose }: { item: Item; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => toDraft(item));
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
      return updateItem(item.id, {
        title: draft.title.trim() || null,
        price,
        image_url: draft.image_url.trim() || null,
        store: draft.store.trim() || null,
      });
    },
    onSuccess: (updated) => {
      replaceInCache(updated);
      toast.success("Saved");
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't save"),
  });

  const refetch = useMutation({
    mutationFn: () => refetchItem(item.id),
    onSuccess: (updated) => {
      replaceInCache(updated);
      if (updated.fetch_status === "ok") toast.success("Got the details");
      else toast.message("The store still isn't sharing everything. Fill in the rest below.");
    },
    onError: () => toast.error("Couldn't reach the store"),
  });

  const remove = useMutation({
    mutationFn: () => deleteItem(item.id),
    onSuccess: () => {
      queryClient.setQueryData<Item[]>(itemsQuery.queryKey, (old) =>
        old?.filter((i) => i.id !== item.id),
      );
      toast.success("Removed");
      onClose();
    },
    onError: () => toast.error("Couldn't remove it"),
  });

  const set = (key: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement>) =>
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
        <div className="space-y-2">
          <ProductImage
            src={draft.image_url || null}
            alt={draft.title}
            className="aspect-square w-full rounded-lg border"
          />
          <Button asChild variant="outline" className="w-full">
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
    </>
  );
}
