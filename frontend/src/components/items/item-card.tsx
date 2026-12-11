import { PencilLine } from "lucide-react";
import { PersonAvatar } from "@/components/person-avatar";
import { ProductImage } from "@/components/items/product-image";
import { Skeleton } from "@/components/ui/skeleton";
import { formatPrice, hostOf, needsDetails, type Item } from "@/lib/items";

export function ItemCard({
  item,
  people,
  label,
  onOpen,
}: {
  item: Item;
  people: string[];
  /** e.g. "Couch · Living room" */
  label?: string | null;
  onOpen: (item: Item) => void;
}) {
  const price = formatPrice(item.price, item.currency);
  const missing = needsDetails(item);
  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      className="group flex flex-col overflow-hidden rounded-xl border bg-card text-left shadow-xs transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="relative">
        <ProductImage
          src={item.image_url}
          alt={item.title ?? ""}
          className="aspect-square w-full border-b"
        />
        {missing && (
          <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
            <PencilLine className="size-3" /> Add details
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate font-medium uppercase tracking-wide">
            {item.store ?? hostOf(item.url)}
          </span>
          <PersonAvatar person={item.added_by} people={people} className="size-5 text-[10px]" />
        </div>
        <p className="line-clamp-2 text-sm leading-snug font-medium">
          {item.title ?? <span className="text-muted-foreground italic">{hostOf(item.url)}</span>}
        </p>
        {label && <p className="truncate text-xs text-muted-foreground">{label}</p>}
        <p className="mt-auto pt-1 text-base font-semibold">
          {price ?? <span className="text-sm font-normal text-muted-foreground">No price</span>}
        </p>
      </div>
    </button>
  );
}

export function ItemCardSkeleton({ url }: { url: string }) {
  return (
    <div className="flex flex-col overflow-hidden rounded-xl border bg-card shadow-xs">
      <Skeleton className="aspect-square w-full rounded-none" />
      <div className="space-y-2 p-3">
        <p className="truncate text-xs text-muted-foreground">Fetching {hostOf(url)}…</p>
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-5 w-16" />
      </div>
    </div>
  );
}
