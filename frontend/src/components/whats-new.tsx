import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PersonAvatar } from "@/components/person-avatar";
import { ProductImage } from "@/components/items/product-image";
import {
  activityQuery,
  describe,
  markActivitySeen,
  summarize,
  timeAgo,
  type Activity,
} from "@/lib/activity";
import { cn } from "@/lib/utils";

/** "Yogeeta added 3 items, hearted the rug and left a note on the sofa." Only the other
 * person's activity since you last tapped Got it. */
export function WhatsNew({
  people,
  onOpen,
}: {
  people: string[];
  onOpen: (itemId: number) => void;
}) {
  const queryClient = useQueryClient();
  const { data } = useQuery(activityQuery);
  const [open, setOpen] = useState(false);
  const seen = useMutation({
    mutationFn: (as_of: string) => markActivitySeen(as_of),
    onMutate: (as_of) =>
      // Hide straight away; anything that arrived after the strip loaded stays.
      queryClient.setQueryData<Activity>(activityQuery.queryKey, (a) =>
        a ? { ...a, since: as_of, events: a.events.filter((e) => e.at > as_of) } : a,
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: activityQuery.queryKey }),
  });

  if (!data || data.events.length === 0) return null;
  const lines = summarize(data.events);

  return (
    <section
      aria-label="What's new"
      className="rounded-xl border border-primary/20 bg-accent/60 px-4 py-3 text-sm"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="w-full min-w-0 space-y-1 sm:w-auto sm:flex-1">
          {lines.map((l) => (
            <p key={l.person} className="flex items-start gap-2">
              <PersonAvatar
                person={l.person}
                people={people}
                className="mt-px size-5 text-[10px]"
              />
              <span>
                <span className="font-medium">{l.person}</span> {l.text}.
              </span>
            </p>
          ))}
        </div>
        <div className="ml-auto flex gap-1">
          <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <ChevronDown className={cn("size-4 transition", open && "rotate-180")} />
            {open ? "Hide" : "Show"}
          </Button>
          <Button size="sm" variant="outline" onClick={() => seen.mutate(data.as_of)}>
            <Check className="size-4" /> Got it
          </Button>
        </div>
      </div>
      {open && (
        <ul className="mt-3 divide-y border-t">
          {data.events.map((e, n) => (
            <li key={`${e.kind}-${e.item_id}-${e.at}-${n}`}>
              <button
                type="button"
                onClick={() => onOpen(e.item_id)}
                className="flex w-full items-center gap-3 py-2 text-left hover:bg-background/50"
              >
                <ProductImage
                  src={e.image_url}
                  alt=""
                  className="size-10 shrink-0 rounded-md border"
                />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-1">
                    <span className="font-medium">{e.person}</span> {describe(e)}{" "}
                    {e.title ?? "an item"}
                  </span>
                  {e.detail && (
                    <span className="line-clamp-1 text-xs text-muted-foreground">“{e.detail}”</span>
                  )}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(e.at)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
