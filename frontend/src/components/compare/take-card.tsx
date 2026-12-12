import { Loader2, RefreshCw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api";
import { timeAgo } from "@/lib/activity";
import type { useTake } from "@/lib/use-take";

export function TakeCard({ take }: { take: ReturnType<typeof useTake> }) {
  const { saved, ask } = take;
  const data = ask.isPending ? null : saved.data;
  const thinking = ask.isPending || (saved.isPending && !saved.isError);

  return (
    <section
      aria-label="Claude's take"
      aria-busy={thinking}
      className="mb-5 rounded-xl border bg-card p-4 shadow-xs sm:p-5"
    >
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold">
          <Sparkles className="size-4 text-primary" /> Claude's take
        </h2>
        {data?.take && data.created_at && !data.stale && (
          <span className="text-xs text-muted-foreground">{timeAgo(data.created_at)}</span>
        )}
        {data?.take && data.stale && (
          <span className="inline-flex items-center gap-2 text-xs text-amber-800">
            Out of date: something changed since
            <Button size="sm" variant="outline" className="h-7" onClick={() => ask.mutate()}>
              <RefreshCw className="size-3.5" /> Update
            </Button>
          </span>
        )}
      </div>

      {thinking ? (
        <div className="space-y-2">
          <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Claude is reading the details and your
            notes…
          </p>
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-11/12" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ) : ask.isError || saved.isError || !data?.take ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {ask.error instanceof ApiError
            ? `${ask.error.message}.`
            : "Claude couldn't write a take just now."}
          <Button size="sm" variant="outline" className="h-7" onClick={() => ask.mutate()}>
            Try again
          </Button>
        </p>
      ) : (
        <p
          className={data.stale ? "text-sm leading-relaxed opacity-60" : "text-sm leading-relaxed"}
        >
          {data.take.summary}
        </p>
      )}
    </section>
  );
}
