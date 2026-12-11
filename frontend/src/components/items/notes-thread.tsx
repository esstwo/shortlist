import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Send, X } from "lucide-react";
import { toast } from "sonner";
import { PersonAvatar } from "@/components/person-avatar";
import { Button } from "@/components/ui/button";
import {
  addComment,
  commentsQuery,
  deleteComment,
  itemsQuery,
  type Comment,
  type Item,
} from "@/lib/items";

function when(iso: string) {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function NotesThread({ item, me, people }: { item: Item; me: string; people: string[] }) {
  const queryClient = useQueryClient();
  const comments = useQuery(commentsQuery(item.id));
  const [text, setText] = useState("");

  const bumpCount = (delta: number) =>
    queryClient.setQueryData<Item[]>(itemsQuery.queryKey, (old) =>
      old?.map((i) => (i.id === item.id ? { ...i, comment_count: i.comment_count + delta } : i)),
    );

  const add = useMutation({
    mutationFn: (body: string) => addComment(item.id, body),
    onSuccess: (c) => {
      queryClient.setQueryData<Comment[]>(commentsQuery(item.id).queryKey, (old) => [
        ...(old ?? []),
        c,
      ]);
      bumpCount(1);
      setText("");
    },
    onError: () => toast.error("Couldn't save the note"),
  });
  const remove = useMutation({
    mutationFn: (id: number) => deleteComment(item.id, id),
    onSuccess: (_, id) => {
      queryClient.setQueryData<Comment[]>(commentsQuery(item.id).queryKey, (old) =>
        old?.filter((c) => c.id !== id),
      );
      bumpCount(-1);
    },
    onError: () => toast.error("Couldn't delete the note"),
  });

  const submit = () => {
    const body = text.trim();
    if (body && !add.isPending) add.mutate(body);
  };

  return (
    <section className="space-y-3 border-t pt-4">
      <h3 className="text-sm font-medium">Notes</h3>
      {comments.isPending ? (
        <Loader2 className="size-4 animate-spin text-muted-foreground" />
      ) : comments.data?.length ? (
        <ul className="space-y-3">
          {comments.data.map((c) => (
            <li key={c.id} className="group flex gap-2.5">
              <PersonAvatar person={c.person} people={people} className="size-7 text-xs" />
              <div className="min-w-0 flex-1">
                <p className="text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{c.person}</span> ·{" "}
                  {when(c.created_at)}
                </p>
                <p className="text-sm break-words whitespace-pre-wrap">{c.body}</p>
              </div>
              {c.person === me && (
                <button
                  type="button"
                  onClick={() => remove.mutate(c.id)}
                  className="self-start rounded p-1 text-muted-foreground opacity-0 transition group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100"
                  aria-label="Delete note"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          No notes yet. Measurements, doubts, "wait for a sale"…
        </p>
      )}
      <div className="flex items-end gap-2">
        <textarea
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder="Add a note…"
          aria-label="Add a note"
          maxLength={2000}
          className="field-sizing-content max-h-32 min-h-9 flex-1 resize-none rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        />
        <Button
          size="icon"
          onClick={submit}
          disabled={!text.trim() || add.isPending}
          aria-label="Save note"
        >
          {add.isPending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Send className="size-4" />
          )}
        </Button>
      </div>
    </section>
  );
}
