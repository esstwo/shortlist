import { useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Bookmark, Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { bookmarkletCode } from "@/lib/capture";

export const Route = createFileRoute("/_app/save-button")({ component: SaveButtonPage });

function SaveButtonPage() {
  const code = bookmarkletCode(window.location.origin);
  const linkRef = useRef<HTMLAnchorElement>(null);
  const [copied, setCopied] = useState(false);

  // React blocks javascript: URLs in JSX props, so set the bookmarklet href directly.
  useEffect(() => {
    linkRef.current?.setAttribute("href", code);
  }, [code]);

  return (
    <main className="mx-auto max-w-2xl space-y-8 px-4 py-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">The Save button</h1>
        <p className="text-muted-foreground">
          Some stores (Amazon, Wayfair, Home Depot) don't let Shortlist read their pages. This
          button gets around that: it reads the product page you're looking at, in your own browser,
          and saves it, with the photo, price, and the size or color you picked.
        </p>
      </div>

      <section className="space-y-4 rounded-2xl border bg-card p-6">
        <h2 className="font-semibold">On a computer</h2>
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>
            Show your bookmarks bar: <kbd className="rounded border px-1">⌘⇧B</kbd> in Chrome, or
            View → Show Favorites Bar in Safari.
          </li>
          <li>Drag this button onto the bookmarks bar:</li>
        </ol>
        <div className="flex justify-center py-2">
          <a
            ref={linkRef}
            onClick={(e) => e.preventDefault()}
            className="inline-flex cursor-grab items-center gap-2 rounded-full bg-primary px-5 py-2.5 font-medium text-primary-foreground shadow-md active:cursor-grabbing"
            title="Drag me to your bookmarks bar"
          >
            <Bookmark className="size-4" /> Save to Shortlist
          </a>
        </div>
        <ol start={3} className="list-decimal space-y-2 pl-5 text-sm">
          <li>On any product page, click Save to Shortlist in your bookmarks bar.</li>
          <li>A small window shows what it found. Check it, then click Add to Shortlist.</li>
        </ol>
        <p className="text-sm text-muted-foreground">
          Already added the link from your phone and it's missing details? Open the product on your
          computer and click the button. It fills in what's missing.
        </p>
      </section>

      <section className="space-y-3 rounded-2xl border bg-card p-6">
        <h2 className="font-semibold">On an iPhone (optional, a bit fiddly)</h2>
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>In Safari, bookmark any page, and name it "Save to Shortlist".</li>
          <li>
            Copy the code below, then edit that bookmark and paste the code in as its address.
          </li>
          <li>On a product page, tap the address bar and pick Save to Shortlist from bookmarks.</li>
        </ol>
        <Button
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          {copied ? "Copied" : "Copy button code"}
        </Button>
      </section>
    </main>
  );
}
