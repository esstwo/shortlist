import { Check, Heart, MessageSquare, PencilLine } from "lucide-react";
import { PersonAvatar } from "@/components/person-avatar";
import { HeartButton } from "@/components/items/heart-button";
import { ProductImage } from "@/components/items/product-image";
import { Skeleton } from "@/components/ui/skeleton";
import { formatPrice, hostOf, needsDetails, STATUS, type Item } from "@/lib/items";
import { cn } from "@/lib/utils";

export function ItemCard({
  item,
  me,
  people,
  label,
  selected,
  isNew,
  onOpen,
}: {
  item: Item;
  me: string;
  people: string[];
  /** e.g. "Couch · Living room" */
  label?: string | null;
  /** Set while choosing items to compare: the card toggles instead of opening. */
  selected?: boolean;
  /** Something new from the other person since you last opened it. */
  isNew?: boolean;
  onOpen: (item: Item) => void;
}) {
  const selecting = selected !== undefined;
  const price = formatPrice(item.price, item.currency);
  const missing = needsDetails(item);
  const bothLiked = people.length > 1 && people.every((p) => item.votes.includes(p));
  const others = item.votes.filter((p) => p !== me);
  const dimmed = item.status === "rejected";

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selecting ? selected : undefined}
      onClick={() => onOpen(item)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(item);
        }
      }}
      className={cn(
        "group flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card text-left shadow-xs transition hover:-translate-y-0.5 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        bothLiked && "ring-2 ring-rose-300",
        dimmed && !selected && "opacity-60",
        selected && "ring-2 ring-primary",
      )}
    >
      <div className="relative">
        <ProductImage
          src={item.image_url}
          alt={item.title ?? ""}
          className="aspect-square w-full border-b"
        />
        <div className="absolute top-2 left-2 flex flex-wrap gap-1">
          {item.status !== "considering" && (
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-xs font-medium",
                STATUS[item.status].badge,
              )}
            >
              {STATUS[item.status].label}
            </span>
          )}
          {missing && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
              <PencilLine className="size-3" /> Add details
            </span>
          )}
        </div>
        {isNew && !selecting && (
          <span
            className="absolute top-2.5 right-2.5 size-3 rounded-full bg-primary ring-2 ring-white"
            title="Something new"
          >
            <span className="sr-only">New</span>
          </span>
        )}
        {selecting && (
          <span
            className={cn(
              "absolute top-2 right-2 flex size-7 items-center justify-center rounded-full border-2 shadow-sm",
              selected
                ? "border-primary bg-primary text-primary-foreground"
                : "border-foreground/30 bg-white/90",
            )}
            aria-hidden
          >
            {selected && <Check className="size-4" />}
          </span>
        )}
        {bothLiked && (
          <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-rose-500 px-2 py-0.5 text-xs font-medium text-white shadow-sm">
            <Heart className="size-3 fill-white" /> Both
          </span>
        )}
        <div className="absolute right-2 bottom-2 flex items-center gap-1">
          {!bothLiked &&
            others.map((p) => (
              <span key={p} className="relative" title={`${p} likes this`}>
                <PersonAvatar
                  person={p}
                  people={people}
                  className="size-6 text-[10px] ring-2 ring-white"
                />
                <Heart className="absolute -right-1 -bottom-1 size-3 fill-rose-500 text-rose-500" />
              </span>
            ))}
          <HeartButton item={item} me={me} />
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate font-medium tracking-wide uppercase">
            {item.store ?? hostOf(item.url)}
          </span>
          <PersonAvatar person={item.added_by} people={people} className="size-5 text-[10px]" />
        </div>
        <p className="line-clamp-2 text-sm leading-snug font-medium">
          {item.title ?? <span className="text-muted-foreground italic">{hostOf(item.url)}</span>}
        </p>
        {label && <p className="truncate text-xs text-muted-foreground">{label}</p>}
        <div className="mt-auto flex items-end justify-between pt-1">
          <p className="text-base font-semibold">
            {price ?? <span className="text-sm font-normal text-muted-foreground">No price</span>}
          </p>
          {item.comment_count > 0 && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <MessageSquare className="size-3.5" /> {item.comment_count}
            </span>
          )}
        </div>
      </div>
    </div>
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
