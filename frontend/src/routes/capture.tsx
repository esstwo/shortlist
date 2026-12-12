import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ProductImage } from "@/components/items/product-image";
import { ApiError } from "@/lib/api";
import { meQuery } from "@/lib/auth";
import {
  CAPTURE_ACK,
  CAPTURE_MESSAGE,
  previewCapture,
  saveCapture,
  type CapturePreview,
} from "@/lib/capture";
import { hostOf } from "@/lib/items";

/** Popup opened by the "Save to Shortlist" bookmarklet. */
export const Route = createFileRoute("/capture")({ component: CapturePage });

type State =
  | { step: "waiting" }
  | { step: "reading"; url: string }
  | { step: "preview"; preview: CapturePreview }
  | { step: "saving"; preview: CapturePreview }
  | { step: "done"; created: boolean }
  | { step: "error"; message: string };

function CapturePage() {
  const me = useQuery({ ...meQuery, retry: false });
  const signedIn = !!me.data?.person;
  const [state, setState] = useState<State>({ step: "waiting" });
  const received = useRef(false);

  useEffect(() => {
    if (!signedIn) return;
    function onMessage(e: MessageEvent) {
      const data = e.data as { type?: string; url?: string; html?: string } | null;
      if (data?.type !== CAPTURE_MESSAGE || !data.url || !data.html) return;
      (e.source as Window | null)?.postMessage(CAPTURE_ACK, e.origin);
      if (received.current) return;
      received.current = true;
      setState({ step: "reading", url: data.url });
      previewCapture(data.url, data.html)
        .then((preview) => setState({ step: "preview", preview }))
        .catch((err) =>
          setState({
            step: "error",
            message: err instanceof ApiError ? err.message : "Couldn't read that page.",
          }),
        );
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [signedIn]);

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 p-5">
      <div className="flex items-center gap-2">
        <img src="/favicon.svg" alt="" className="size-7" />
        <span className="text-lg font-semibold tracking-tight">Save to Shortlist</span>
      </div>
      {me.isPending ? (
        <Spinner text="Checking you're signed in…" />
      ) : !signedIn ? (
        <div className="space-y-3 rounded-xl border bg-card p-5 text-sm">
          <p>You're signed out of Shortlist in this browser.</p>
          <Button asChild>
            <a href="/login" target="_blank" rel="noopener">
              Sign in
            </a>
          </Button>
          <p className="text-muted-foreground">
            Then go back to the store page and click Save to Shortlist again.
          </p>
        </div>
      ) : state.step === "waiting" ? (
        <Spinner text="Waiting for the store page…" />
      ) : state.step === "reading" ? (
        <Spinner text={`Reading ${hostOf(state.url)}…`} />
      ) : state.step === "error" ? (
        <p className="rounded-xl border border-destructive/30 bg-card p-5 text-sm text-destructive">
          {state.message}
        </p>
      ) : state.step === "done" ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border bg-card p-8 text-center">
          <CheckCircle2 className="size-10 text-green-600" />
          <p className="font-medium">{state.created ? "Added to Shortlist" : "Details updated"}</p>
          <Button variant="outline" onClick={() => window.close()}>
            Close
          </Button>
        </div>
      ) : (
        <PreviewForm
          preview={state.preview}
          saving={state.step === "saving"}
          onSave={async (edited) => {
            setState({ step: "saving", preview: state.preview });
            try {
              const res = await saveCapture(edited);
              setState({ step: "done", created: res.created });
              setTimeout(() => window.close(), 1500);
            } catch (err) {
              setState({
                step: "error",
                message: err instanceof ApiError ? err.message : "Couldn't save it.",
              });
            }
          }}
        />
      )}
    </main>
  );
}

function Spinner({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-card p-5 text-sm text-muted-foreground">
      <Loader2 className="size-4 animate-spin" /> {text}
    </div>
  );
}

function PreviewForm({
  preview,
  saving,
  onSave,
}: {
  preview: CapturePreview;
  saving: boolean;
  onSave: (data: Parameters<typeof saveCapture>[0]) => void;
}) {
  const [title, setTitle] = useState(preview.title ?? "");
  const [price, setPrice] = useState(preview.price != null ? String(preview.price) : "");
  const priceNum = price.trim() === "" ? null : Number(price.replace(/[$,\s]/g, ""));
  const priceValid = priceNum === null || (!Number.isNaN(priceNum) && priceNum >= 0);

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!priceValid) return;
        onSave({
          url: preview.url,
          title: title.trim() || null,
          image_url: preview.image_url,
          price: priceNum,
          currency: preview.currency,
          store: preview.store,
          description: preview.description,
          spec_text: preview.spec_text,
        });
      }}
    >
      <div className="overflow-hidden rounded-xl border bg-card">
        <ProductImage
          src={preview.image_url}
          alt={title}
          className="aspect-[4/3] w-full border-b"
        />
        <div className="space-y-3 p-4">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {preview.store ?? hostOf(preview.url)}
          </p>
          <div className="space-y-1.5">
            <Label htmlFor="cap-title">Name</Label>
            <Input id="cap-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cap-price">Price ($)</Label>
            <Input
              id="cap-price"
              inputMode="decimal"
              placeholder="Type the price if it's missing"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              aria-invalid={!priceValid}
            />
          </div>
        </div>
      </div>
      {preview.existing_item_id && (
        <p className="text-sm text-muted-foreground">
          This is already on the list. Saving fills in anything it's missing.
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" className="h-11 flex-1" disabled={saving || !priceValid}>
          {saving && <Loader2 className="size-4 animate-spin" />}
          {preview.existing_item_id ? "Update details" : "Add to Shortlist"}
        </Button>
        <Button type="button" variant="outline" className="h-11" onClick={() => window.close()}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
