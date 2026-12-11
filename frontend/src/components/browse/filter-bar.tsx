import { Link } from "@tanstack/react-router";
import { Heart } from "lucide-react";
import { STATUS_FILTERS, type BrowseSearch, type SortOrder } from "@/lib/browse";
import { cn } from "@/lib/utils";

const SORTS: { value: SortOrder; label: string }[] = [
  { value: "new", label: "Newest" },
  { value: "price-asc", label: "Price: low to high" },
  { value: "price-desc", label: "Price: high to low" },
];

export function FilterBar({
  search,
  onSort,
}: {
  search: BrowseSearch;
  onSort: (sort: SortOrder) => void;
}) {
  const status = search.status ?? "active";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
        {STATUS_FILTERS.map((f) => (
          <Link
            key={f.value}
            to="/"
            search={{ ...search, status: f.value === "active" ? undefined : f.value }}
            className={cn(
              "shrink-0 rounded-full px-3 py-1 text-sm whitespace-nowrap transition",
              status === f.value
                ? "bg-foreground text-background"
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            {f.label}
          </Link>
        ))}
      </div>
      <div className="flex items-center gap-2 sm:ml-auto">
        <Link
          to="/"
          search={{ ...search, liked: search.liked ? undefined : true }}
          aria-pressed={!!search.liked}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition",
            search.liked
              ? "border-rose-300 bg-rose-50 text-rose-700"
              : "text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        >
          <Heart className={cn("size-3.5", search.liked && "fill-rose-500 text-rose-500")} />
          We both like
        </Link>
        <select
          aria-label="Sort"
          value={search.sort ?? "new"}
          onChange={(e) => onSort(e.target.value as SortOrder)}
          className="h-8 rounded-full border bg-card px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {SORTS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
