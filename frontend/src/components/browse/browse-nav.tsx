import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";
import type { BrowseSearch, Entry } from "@/lib/browse";

export function ViewToggle({ by, search }: { by: "category" | "room"; search: BrowseSearch }) {
  return (
    <div className="inline-flex rounded-lg border bg-muted p-0.5 text-sm" role="tablist">
      {(["category", "room"] as const).map((v) => (
        <Link
          key={v}
          to="/"
          search={{ by: v, status: search.status, liked: search.liked, sort: search.sort }}
          role="tab"
          aria-selected={by === v}
          className={cn(
            "rounded-md px-3 py-1.5 font-medium transition",
            by === v ? "bg-background shadow-xs" : "text-muted-foreground hover:text-foreground",
          )}
        >
          By {v}
        </Link>
      ))}
    </div>
  );
}

/** Desktop sidebar: categories (with nested types for the open one) or rooms. */
export function Sidebar({ top, sub }: { top: Entry[]; sub: Entry[] }) {
  return (
    <nav className="sticky top-20 space-y-0.5 text-sm">
      {top.map((e) => (
        <div key={e.key}>
          <NavLink entry={e} />
          {e.active && sub.length > 0 && (
            <div className="my-1 ml-3 space-y-0.5 border-l pl-2">
              {sub.map((s) => (
                <NavLink key={s.key} entry={s} small />
              ))}
            </div>
          )}
        </div>
      ))}
    </nav>
  );
}

function NavLink({ entry, small }: { entry: Entry; small?: boolean }) {
  return (
    <Link
      to="/"
      search={entry.search}
      className={cn(
        "flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 transition",
        small && "py-1 text-[13px]",
        entry.active
          ? "bg-accent font-medium text-accent-foreground"
          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
      )}
    >
      <span className="truncate">{entry.label}</span>
      <span className="text-xs tabular-nums opacity-70">{entry.count}</span>
    </Link>
  );
}

/** Phone: horizontally scrolling chips, with a second row for types. */
export function Chips({ top, sub }: { top: Entry[]; sub: Entry[] }) {
  return (
    <div className="-mx-4 space-y-2">
      <ChipRow entries={top} />
      {sub.length > 0 && <ChipRow entries={sub} small />}
    </div>
  );
}

function ChipRow({ entries, small }: { entries: Entry[]; small?: boolean }) {
  return (
    <div className="flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
      {entries.map((e) => (
        <Link
          key={e.key}
          to="/"
          search={e.search}
          className={cn(
            "shrink-0 rounded-full border px-3 py-1.5 text-sm whitespace-nowrap transition",
            small && "py-1 text-xs",
            e.active
              ? "border-primary bg-primary text-primary-foreground"
              : "bg-card text-foreground hover:bg-accent",
          )}
        >
          {e.label} <span className="opacity-70">{e.count}</span>
        </Link>
      ))}
    </div>
  );
}
