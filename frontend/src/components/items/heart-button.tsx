import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Heart } from "lucide-react";
import { toast } from "sonner";
import { itemsQuery, setVote, type Item } from "@/lib/items";
import { cn } from "@/lib/utils";

/** The signed-in person's heart on an item, with an optimistic update. */
export function HeartButton({
  item,
  me,
  className,
  showLabel,
}: {
  item: Item;
  me: string;
  className?: string;
  showLabel?: boolean;
}) {
  const queryClient = useQueryClient();
  const liked = item.votes.includes(me);
  const mutation = useMutation({
    mutationFn: (next: boolean) => setVote(item.id, next),
    onMutate: (next) => {
      queryClient.setQueryData<Item[]>(itemsQuery.queryKey, (old) =>
        old?.map((i) =>
          i.id === item.id
            ? {
                ...i,
                votes: next
                  ? [...new Set([...i.votes, me])].sort()
                  : i.votes.filter((p) => p !== me),
              }
            : i,
        ),
      );
    },
    onSuccess: (updated) =>
      queryClient.setQueryData<Item[]>(itemsQuery.queryKey, (old) =>
        old?.map((i) => (i.id === updated.id ? updated : i)),
      ),
    onError: () => {
      toast.error("Couldn't save that");
      queryClient.invalidateQueries({ queryKey: itemsQuery.queryKey });
    },
  });

  return (
    <button
      type="button"
      aria-pressed={liked}
      aria-label={liked ? "Remove your heart" : "Heart this"}
      onClick={(e) => {
        e.stopPropagation();
        mutation.mutate(!liked);
      }}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full transition active:scale-90",
        showLabel
          ? "border px-3 py-1.5 text-sm hover:bg-accent"
          : "size-9 justify-center bg-white/90 shadow-sm backdrop-blur hover:bg-white",
        className,
      )}
    >
      <Heart
        className={cn("size-[18px]", liked ? "fill-rose-500 text-rose-500" : "text-foreground/70")}
      />
      {showLabel && (liked ? "You like this" : "Like")}
    </button>
  );
}
