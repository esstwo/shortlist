import { api } from "@/lib/api";
import type { Item } from "@/lib/items";

export const CAPTURE_MESSAGE = "shortlist-capture";
export const CAPTURE_ACK = "shortlist-ack";

/**
 * The bookmarklet. Runs on the store's page: opens Shortlist's /capture window and keeps
 * offering it the page's rendered HTML until /capture acknowledges (up to ~30 s).
 * Nothing is sent to the store or anywhere else; the HTML goes only to the Shortlist window.
 */
export function bookmarkletCode(origin: string): string {
  const js = `(function(){var A=${JSON.stringify(origin)},w=window.open(A+"/capture","shortlist-capture","width=480,height=680");if(!w){alert("Allow pop-ups for this site to use Save to Shortlist.");return}var d={type:"${CAPTURE_MESSAGE}",url:location.href,html:document.documentElement.outerHTML},n=0,t=setInterval(function(){try{w.postMessage(d,A)}catch(e){}if(++n>120)clearInterval(t)},250);window.addEventListener("message",function(e){if(e.origin===A&&e.data==="${CAPTURE_ACK}")clearInterval(t)})})()`;
  return `javascript:${encodeURIComponent(js)}`;
}

export type CapturePreview = {
  url: string;
  store: string | null;
  title: string | null;
  image_url: string | null;
  price: number | null;
  currency: string | null;
  description: string | null;
  spec_text: string | null;
  fetch_status: "ok" | "partial" | "blocked";
  existing_item_id: number | null;
};

async function gzip(text: string): Promise<Blob> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(stream).blob();
}

export async function previewCapture(url: string, html: string): Promise<CapturePreview> {
  return api<CapturePreview>("/items/capture", {
    method: "POST",
    headers: { "Content-Type": "application/gzip", "X-Capture-Url": url },
    body: await gzip(html),
  });
}

export const saveCapture = (data: {
  url: string;
  title: string | null;
  image_url: string | null;
  price: number | null;
  currency: string | null;
  store: string | null;
  description: string | null;
  spec_text: string | null;
}) =>
  api<{ item: Item; created: boolean }>("/items/save-capture", {
    method: "POST",
    body: JSON.stringify(data),
  });
