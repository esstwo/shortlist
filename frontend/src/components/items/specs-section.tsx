import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Pencil, Plus, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError } from "@/lib/api";
import { itemsQuery, updateItem, type Item, type Specs } from "@/lib/items";
import { emptySpecs, hasSpecs, specRows } from "@/lib/specs";

/** The item's comparable details: view, edit by hand, or refresh from the store. */
export function SpecsSection({
  item,
  refreshing,
  onRefresh,
}: {
  item: Item;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const specs = item.specs;

  const refresh = (
    <Button size="sm" variant="ghost" onClick={onRefresh} disabled={refreshing}>
      {refreshing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
      Refresh details
    </Button>
  );

  return (
    <section className="space-y-3 border-t pt-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Details</h3>
        {!editing && (
          <div className="flex items-center gap-1">
            {refresh}
            <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
              <Pencil className="size-4" /> Edit
            </Button>
          </div>
        )}
      </div>
      {editing ? (
        <SpecsEditor item={item} onDone={() => setEditing(false)} />
      ) : hasSpecs(specs) ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          {specRows(specs).map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">
          {item.specs_pending
            ? "Reading the details from the store page…"
            : specs
              ? "The store page didn't list size, material or ratings. Add them by hand if you know them."
              : "No details yet. Refresh details reads them from the store page (or use the Save button there)."}
        </p>
      )}
    </section>
  );
}

type ExtraDraft = { label: string; value: string };

function SpecsEditor({ item, onDone }: { item: Item; onDone: () => void }) {
  const queryClient = useQueryClient();
  const start = item.specs ?? emptySpecs();
  const str = (v: number | string | null) => (v == null ? "" : String(v));
  const [d, setD] = useState({
    width_in: str(start.width_in),
    depth_in: str(start.depth_in),
    height_in: str(start.height_in),
    material: str(start.material),
    color: str(start.color),
    rating: str(start.rating),
    review_count: str(start.review_count),
  });
  const [extras, setExtras] = useState<ExtraDraft[]>(start.extras);

  const save = useMutation({
    mutationFn: () => {
      const num = (v: string, label: string, max: number) => {
        if (!v.trim()) return null;
        const x = Number(v);
        if (Number.isNaN(x) || x < 0 || x > max) throw new ApiError(422, `Check the ${label}`);
        return x;
      };
      const specs: Specs = {
        width_in: num(d.width_in, "width", 2000) || null,
        depth_in: num(d.depth_in, "depth", 2000) || null,
        height_in: num(d.height_in, "height", 2000) || null,
        material: d.material.trim() || null,
        color: d.color.trim() || null,
        rating: num(d.rating, "rating (0–5)", 5),
        review_count:
          d.review_count.trim() === "" ? null : Math.round(num(d.review_count, "ratings", 1e9)!),
        extras: extras
          .map((e) => ({ label: e.label.trim(), value: e.value.trim() }))
          .filter((e) => e.label && e.value),
      };
      return updateItem(item.id, { specs });
    },
    onSuccess: (updated) => {
      queryClient.setQueryData<Item[]>(itemsQuery.queryKey, (old) =>
        old?.map((i) => (i.id === updated.id ? updated : i)),
      );
      toast.success("Details saved");
      onDone();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't save"),
  });

  const field = (key: keyof typeof d) => ({
    id: `spec-${key}`,
    value: d[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      setD((x) => ({ ...x, [key]: e.target.value })),
  });

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div className="grid grid-cols-3 gap-2">
        {(
          [
            ["width_in", "Width (in)"],
            ["depth_in", "Depth (in)"],
            ["height_in", "Height (in)"],
          ] as const
        ).map(([key, label]) => (
          <div key={key} className="space-y-1">
            <Label htmlFor={`spec-${key}`} className="text-xs">
              {label}
            </Label>
            <Input inputMode="decimal" {...field(key)} />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label htmlFor="spec-material" className="text-xs">
            Material
          </Label>
          <Input maxLength={80} {...field("material")} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="spec-color" className="text-xs">
            Color
          </Label>
          <Input maxLength={80} {...field("color")} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="spec-rating" className="text-xs">
            Rating (out of 5)
          </Label>
          <Input inputMode="decimal" {...field("rating")} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="spec-review_count" className="text-xs">
            Number of ratings
          </Label>
          <Input inputMode="numeric" {...field("review_count")} />
        </div>
      </div>
      <div className="space-y-1.5">
        <p className="text-xs font-medium">Other measurements</p>
        {extras.map((e, i) => (
          <div key={i} className="flex gap-2">
            <Input
              aria-label="Measurement name"
              placeholder="Seat depth"
              maxLength={80}
              value={e.label}
              onChange={(ev) =>
                setExtras((xs) =>
                  xs.map((x, j) => (j === i ? { ...x, label: ev.target.value } : x)),
                )
              }
            />
            <Input
              aria-label="Value"
              placeholder="22 in"
              maxLength={80}
              value={e.value}
              onChange={(ev) =>
                setExtras((xs) =>
                  xs.map((x, j) => (j === i ? { ...x, value: ev.target.value } : x)),
                )
              }
            />
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Remove measurement"
              onClick={() => setExtras((xs) => xs.filter((_, j) => j !== i))}
            >
              <X className="size-4" />
            </Button>
          </div>
        ))}
        {extras.length < 8 && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setExtras((xs) => [...xs, { label: "", value: "" }])}
          >
            <Plus className="size-4" /> Add a measurement
          </Button>
        )}
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && <Loader2 className="size-4 animate-spin" />} Save details
        </Button>
      </div>
    </form>
  );
}
