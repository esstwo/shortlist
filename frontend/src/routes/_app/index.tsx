import { useEffect, useState } from "react";
import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Link2, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AddItemDialog } from "@/components/items/add-item-dialog";
import { ItemCard, ItemCardSkeleton } from "@/components/items/item-card";
import { ItemDialog } from "@/components/items/item-dialog";
import { ApiError } from "@/lib/api";
import { ADD_ITEM_KEY, addItem, itemsQuery, needsDetails, type Item } from "@/lib/items";

export const Route = createFileRoute("/_app/")({
  loader: ({ context }) => context.queryClient.ensureQueryData(itemsQuery),
  component: Home,
});

function Home() {
  const { me } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const items = useQuery(itemsQuery);
  const [addOpen, setAddOpen] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const openItem = items.data?.find((i) => i.id === openId) ?? null;

  const add = useMutation({
    mutationKey: ADD_ITEM_KEY,
    mutationFn: addItem,
    onSuccess: (item) => {
      queryClient.setQueryData<Item[]>(itemsQuery.queryKey, (old) => [item, ...(old ?? [])]);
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

  const list = items.data ?? [];
  const isEmpty = list.length === 0 && pendingUrls.length === 0;

  return (
    <main className="mx-auto max-w-6xl px-4 pt-6 pb-28 sm:pb-12">
      <div className="mb-5 flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Everything</h1>
          {!isEmpty && (
            <p className="text-sm text-muted-foreground">
              {list.length} {list.length === 1 ? "item" : "items"}
            </p>
          )}
        </div>
        <Button onClick={() => setAddOpen(true)} className="hidden sm:inline-flex">
          <Plus className="size-4" /> Add link
        </Button>
      </div>

      {items.isError ? (
        <p className="text-sm text-destructive">Couldn't load items. Refresh to try again.</p>
      ) : isEmpty ? (
        <EmptyState onAdd={() => setAddOpen(true)} />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
          {pendingUrls.map((url, i) => (
            <ItemCardSkeleton key={`pending-${i}-${url}`} url={url} />
          ))}
          {list.map((item) => (
            <ItemCard
              key={item.id}
              item={item}
              people={me.people}
              onOpen={(i) => setOpenId(i.id)}
            />
          ))}
        </div>
      )}

      {/* Phone: thumb-reachable add button */}
      <Button
        onClick={() => setAddOpen(true)}
        size="lg"
        className="fixed right-5 bottom-[max(1.25rem,env(safe-area-inset-bottom))] h-14 rounded-full px-6 shadow-lg sm:hidden"
      >
        <Plus className="size-5" /> Add link
      </Button>

      <AddItemDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onSubmit={(url) => {
          setAddOpen(false);
          add.mutate(url);
        }}
      />
      <ItemDialog item={openItem} onClose={() => setOpenId(null)} />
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
