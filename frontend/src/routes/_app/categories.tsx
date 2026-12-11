import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api";
import { itemsQuery } from "@/lib/items";
import {
  addRoom,
  changeCategory,
  deleteRoom,
  mergeCategory,
  renameRoom,
  reorderRooms,
  taxonomyQuery,
  type Category,
  type Room,
  type Subcategory,
  type Taxonomy,
} from "@/lib/taxonomy";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/categories")({
  loader: ({ context }) => context.queryClient.ensureQueryData(taxonomyQuery),
  component: CategoriesPage,
});

const selectClass =
  "h-8 w-32 shrink-0 rounded-md border bg-card px-2 text-xs text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:w-40";

/** Runs a taxonomy change, refreshes the tree and the items (whose categories may have moved). */
function useTaxonomyChange<A>(
  fn: (arg: A) => Promise<Taxonomy | { taxonomy: Taxonomy; merged_into: string | null }>,
  done?: (arg: A, mergedInto: string | null) => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (res, arg) => {
      const tax = "taxonomy" in res ? res.taxonomy : res;
      queryClient.setQueryData(taxonomyQuery.queryKey, tax);
      queryClient.invalidateQueries({ queryKey: itemsQuery.queryKey });
      done?.(arg, "merged_into" in res ? res.merged_into : null);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't save that"),
  });
}

function CategoriesPage() {
  const { data: tax } = useQuery(taxonomyQuery);
  if (!tax) return null;
  return (
    <main className="mx-auto max-w-3xl space-y-10 px-4 pt-6 pb-16">
      <section className="space-y-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Categories</h1>
          <p className="text-sm text-muted-foreground">
            Claude files new things under these. Rename one, or move a type somewhere else; giving
            two the same name merges them.
          </p>
        </div>
        {tax.categories.length === 0 ? (
          <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
            Nothing sorted yet. Categories appear as you add things.
          </p>
        ) : (
          <div className="space-y-3">
            {tax.categories.map((c) => (
              <CategoryCard key={c.id} category={c} tax={tax} />
            ))}
          </div>
        )}
      </section>

      <RoomsSection rooms={tax.rooms} />
    </main>
  );
}

function CategoryCard({ category, tax }: { category: Category; tax: Taxonomy }) {
  const notify = (_: unknown, into: string | null) => into && toast.success(`Merged into ${into}`);
  const rename = useTaxonomyChange((name: string) => changeCategory(category.id, { name }), notify);
  const merge = useTaxonomyChange((into: number) => mergeCategory(category.id, into), notify);
  const others = tax.categories.filter((c) => c.id !== category.id);

  return (
    <div className="rounded-xl border bg-card">
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <EditableName
          name={rename.isPending ? rename.variables : category.name}
          onSave={(n) => rename.mutate(n)}
          className="font-semibold"
        />
        <CountLink count={category.count} search={{ cat: category.id }} />
        {others.length > 0 && (
          <select
            aria-label={`Merge ${category.name} into another category`}
            className={cn(selectClass, "ml-auto")}
            value=""
            onChange={(e) => merge.mutate(Number(e.target.value))}
          >
            <option value="" disabled>
              Merge into…
            </option>
            {others.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {category.subcategories.length > 0 && (
        <ul className="divide-y">
          {category.subcategories.map((s) => (
            <TypeRow key={s.id} sub={s} parent={category} tax={tax} />
          ))}
        </ul>
      )}
    </div>
  );
}

function TypeRow({ sub, parent, tax }: { sub: Subcategory; parent: Category; tax: Taxonomy }) {
  const notify = (_: unknown, into: string | null) => into && toast.success(`Merged into ${into}`);
  const change = useTaxonomyChange(
    (c: { name?: string; parent_id?: number }) => changeCategory(sub.id, c),
    notify,
  );
  const merge = useTaxonomyChange((into: number) => mergeCategory(sub.id, into), notify);
  const otherParents = tax.categories.filter((c) => c.id !== parent.id);
  const otherTypes = tax.categories.flatMap((c) =>
    c.subcategories.filter((s) => s.id !== sub.id).map((s) => ({ ...s, parent: c.name })),
  );

  return (
    <li className="flex items-center gap-2 py-2 pr-4 pl-7 text-sm">
      <EditableName
        name={(change.isPending && change.variables.name) || sub.name}
        onSave={(name) => change.mutate({ name })}
      />
      <CountLink count={sub.count} search={{ cat: parent.id, sub: sub.id }} />
      <select
        aria-label={`Move or merge ${sub.name}`}
        className={cn(selectClass, "ml-auto")}
        value=""
        onChange={(e) => {
          const [kind, id] = e.target.value.split(":");
          if (kind === "move") change.mutate({ parent_id: Number(id) });
          else merge.mutate(Number(id));
        }}
      >
        <option value="" disabled>
          Move…
        </option>
        {otherParents.length > 0 && (
          <optgroup label="Move to category">
            {otherParents.map((c) => (
              <option key={c.id} value={`move:${c.id}`}>
                {c.name}
              </option>
            ))}
          </optgroup>
        )}
        {otherTypes.length > 0 && (
          <optgroup label="Merge into type">
            {otherTypes.map((s) => (
              <option key={s.id} value={`merge:${s.id}`}>
                {s.parent} › {s.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </li>
  );
}

function RoomsSection({ rooms }: { rooms: Room[] }) {
  const [newRoom, setNewRoom] = useState("");
  const add = useTaxonomyChange(addRoom, () => setNewRoom(""));
  const reorder = useTaxonomyChange(reorderRooms);

  const move = (index: number, delta: number) => {
    const ids = rooms.map((r) => r.id);
    [ids[index], ids[index + delta]] = [ids[index + delta], ids[index]];
    reorder.mutate(ids);
  };

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">Rooms</h2>
        <p className="text-sm text-muted-foreground">
          The rooms Claude can pick from, in the order they're listed everywhere.
        </p>
      </div>
      <div className="rounded-xl border bg-card">
        <ul className="divide-y">
          {rooms.map((r, i) => (
            <RoomRow
              key={r.id}
              room={r}
              onUp={i > 0 ? () => move(i, -1) : undefined}
              onDown={i < rooms.length - 1 ? () => move(i, 1) : undefined}
            />
          ))}
        </ul>
        <form
          className="flex gap-2 border-t p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (newRoom.trim()) add.mutate(newRoom.trim());
          }}
        >
          <Input
            value={newRoom}
            onChange={(e) => setNewRoom(e.target.value)}
            placeholder="Add a room, e.g. Nursery"
            aria-label="New room name"
            maxLength={40}
          />
          <Button type="submit" variant="secondary" disabled={!newRoom.trim() || add.isPending}>
            <Plus className="size-4" /> Add
          </Button>
        </form>
      </div>
    </section>
  );
}

function RoomRow({ room, onUp, onDown }: { room: Room; onUp?: () => void; onDown?: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const rename = useTaxonomyChange((name: string) => renameRoom(room.id, name));
  const remove = useTaxonomyChange(() => deleteRoom(room.id));

  return (
    <li className="flex items-center gap-2 px-4 py-2 text-sm">
      <EditableName
        name={rename.isPending ? rename.variables : room.name}
        onSave={(n) => rename.mutate(n)}
      />
      <CountLink count={room.count} search={{ by: "room", room: room.id }} />
      <div className="ml-auto flex items-center gap-0.5">
        {confirming ? (
          <>
            <span className="mr-1 text-xs text-muted-foreground">
              {room.count > 0
                ? `Remove? ${room.count} ${room.count === 1 ? "item" : "items"} will have no room.`
                : "Remove?"}
            </span>
            <Button size="sm" variant="destructive" onClick={() => remove.mutate(undefined)}>
              Remove
            </Button>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => setConfirming(false)}
              aria-label="Keep"
            >
              <X className="size-4" />
            </Button>
          </>
        ) : (
          <>
            <IconButton label={`Move ${room.name} up`} onClick={onUp}>
              <ArrowUp className="size-4" />
            </IconButton>
            <IconButton label={`Move ${room.name} down`} onClick={onDown}>
              <ArrowDown className="size-4" />
            </IconButton>
            <IconButton label={`Remove ${room.name}`} onClick={() => setConfirming(true)}>
              <Trash2 className="size-4" />
            </IconButton>
          </>
        )}
      </div>
    </li>
  );
}

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  return (
    <Button
      size="icon"
      variant="ghost"
      className="size-8 text-muted-foreground"
      aria-label={label}
      title={label}
      disabled={!onClick}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

function CountLink({
  count,
  search,
}: {
  count: number;
  search: { by?: "room"; cat?: number; sub?: number; room?: number };
}) {
  if (count === 0) return <span className="text-xs text-muted-foreground">0</span>;
  return (
    <Link
      to="/"
      search={{ ...search, status: "all" }}
      className="shrink-0 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
    >
      {count} {count === 1 ? "item" : "items"}
    </Link>
  );
}

function EditableName({
  name,
  onSave,
  className,
}: {
  name: string;
  onSave: (name: string) => void;
  className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);

  const save = () => {
    const next = value.trim();
    setEditing(false);
    if (next && next !== name) onSave(next);
    else setValue(name);
  };

  if (editing)
    return (
      <form
        className="flex min-w-0 items-center gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Input
          autoFocus
          value={value}
          maxLength={40}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setValue(name);
              setEditing(false);
            }
          }}
          onBlur={save}
          className="h-8 w-44"
          aria-label="Name"
        />
        <Button type="submit" size="icon" variant="ghost" className="size-8" aria-label="Save name">
          <Check className="size-4" />
        </Button>
      </form>
    );

  return (
    <button
      type="button"
      onClick={() => {
        setValue(name);
        setEditing(true);
      }}
      className={cn(
        "group inline-flex min-w-0 items-center gap-1.5 rounded px-1 -mx-1 text-left hover:bg-accent",
        className,
      )}
      title="Rename"
      aria-label={`Rename ${name}`}
    >
      <span className="truncate">{name}</span>
      <Pencil className="size-3 shrink-0 text-muted-foreground opacity-0 transition group-hover:opacity-100 max-sm:opacity-60" />
    </button>
  );
}
