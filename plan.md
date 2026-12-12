# Shortlist — Plan (draft v1, 2026-12-10)

> A private shared board where two people collect product links from any store,
> see them auto-sorted by category and room with photo + price, and narrow down
> what to buy.

## 1. Decisions so far

| Topic | Decision |
|---|---|
| Users | Two people. One shared password, then pick "who are you" (stored in the session) so items/notes show *added by* |
| Adding items | Paste a URL in the web app (MVP only path) |
| Product details | Best-effort auto-fetch of title / image / price; any field editable by hand |
| Categorization | AI (Claude Haiku) assigns **Category → Subcategory** and **Room** silently. Taxonomy is fully AI-generated, but the AI is always shown the existing tree so it reuses before creating |
| Rooms | Generic seed list, editable: Living, Dining, Kitchen, Master bedroom, Guest bedroom, Office, Bathrooms, Patio/Outdoor, Garage, Whole house |
| Shortlisting | Status per item, both-of-us voting (hearts), notes/comments |
| Devices | Phone and laptop equally — responsive |
| DB | **Neon Postgres** (new project; free plan allows 100) |
| Stack | FastAPI (Python 3.12) + React 19 / Vite / TS / TanStack Router + Query / shadcn/ui + Tailwind v4 — same as medsafe |
| Hosting | **Vercel Hobby, one project for both**: React static build + FastAPI as a Python serverless function under `/api` |

## 2. Hosting decision

Both frontend and backend run on Vercel (decided 2026-12-10). Render was ruled
out because its 750 free hours/month are shared across the workspace, and
Yaadi's keep-warm pings already use about 730 of them. Going over suspends all
free services until the next month.

What this means for the design:
- **No work after the response is sent.** The serverless function stops once it replies, so fetching the page and categorizing happen inside the request (about 3–6 s) while the UI shows a skeleton card. There are no background tasks.
- **No state in memory.** Login attempts, sessions and anything else that has to persist lives in Neon or the signed cookie.
- **No keep-warm.** A cold start takes about 1–2 s, which is acceptable.
- **Same origin.** `/api/*` and the SPA share one domain, so the session cookie needs no CORS or cross-site setup.
- **Neon connections.** Use Neon's pooled connection string, with a small pool or none at all, because serverless instances come and go.
- **Scheduled jobs**, if needed later (price tracking): Vercel Cron.

## 3. Architecture

```
Browser (React SPA) ──/api/*──▶ FastAPI (Vercel Python fn)
                                   │
                    ┌──────────────┼───────────────┐
                    ▼              ▼               ▼
              Neon Postgres   Store page fetch   Claude Haiku
                              (httpx + parse)    (categorize)
```

### Add-item flow
1. User pastes URL → UI shows a skeleton card → `POST /api/items` does steps 2–5 in the same request (no background work on serverless) and returns the finished item.
2. Normalize URL (strip tracking params, resolve `a.co`/`amzn.to` short links), check for duplicates (warn if the item is already saved).
3. Fetch page with browser-like headers; extract in this order:
   JSON-LD `Product` → OpenGraph / meta tags → site-specific selectors (Amazon, Walmart, Home Depot, Wayfair, Target, IKEA).
4. Call Claude Haiku (`claude-haiku-5-5`) with title + domain + description + existing category tree + room list. It returns JSON `{category, subcategory, room}`.
5. Save → `fetch_status=ok | partial | blocked`. Blocked/partial cards show a "fill in details" prompt. If the title is missing, categorization runs again after the user enters it.

### Auth
- `APP_PASSWORD_HASH` (bcrypt) and `PEOPLE="Sumedh,Yogeeta"` in env vars.
- `POST /api/auth/login {password, person}` → sets an httpOnly, Secure, SameSite=Lax signed session cookie (30-day).
- Failed attempts are rate-limited (stored in DB, e.g. 5 per 15 min per IP).
- Every other `/api/*` route requires the cookie.

## 4. Data model

```
rooms       (id, name, sort_order)
categories  (id, name, parent_id NULL→top level, created_at)          -- 2 levels max
items       (id, url, canonical_url UNIQUE, domain, title, image_url,
             price NUMERIC, currency, description,
             category_id → subcategory, room_id,
             status: considering|shortlisted|purchased|rejected,
             fetch_status: pending|ok|partial|blocked,
             added_by, created_at, updated_at)
votes       (item_id, person, PRIMARY KEY(item_id, person))
comments    (id, item_id, person, body, created_at)
login_attempts (ip, attempted_at)
```

## 5. UI

- **Login:** password field, then two big name buttons: **Sumedh** and **Yogeeta**.
- **Home:** a toggle at the top switches between **By Category** and **By Room**.
  - Desktop: left sidebar tree (Category → Subcategory with item counts), card grid on the right.
  - Phone: horizontal chips for top level, second row for subcategories, 1–2 column cards.
- **Item card:** photo, title, price, store favicon, status badge, two hearts (one each); a "both ❤️" badge shows when you both voted.
- **Filters/sort:** status, room (when browsing by category) or category (when browsing by room), "both liked", sort by price / newest.
- **Add:** floating "+ Add link" button → paste box → skeleton card fills in live.
- **Item detail (side sheet / full screen on phone):** big image, price, "Open on store ↗", status selector, hearts, notes thread, edit all fields including category/room override.
- **Settings:** manage rooms; rename / merge / move categories (needed because the taxonomy is AI-generated and will drift).

## 6. Build phases

- [x] **0. Scaffold** — repo layout (`frontend/`, `api/` FastAPI entrypoint, `vercel.json`), Neon project, single Vercel project, hello-world SPA + `/api/health` deployed end to end; local dev via Vite proxy → uvicorn
- [x] **1. Auth** — password + person picker, session cookie, rate limit
- [x] **2. Add item + extraction** — URL normalize, dedupe, fetch/parse pipeline, manual edit, ScraperAPI fallback, Save to Shortlist button
  - Store results from a laptop (2026-12-11): Walmart, Wayfair, IKEA complete; Amazon complete most of the time (random bot challenge, one retry); Target has no price in its HTML, so the price is typed by hand; Home Depot always blocked (Akamai), so details are typed by hand. On Vercel (data-center IPs) Amazon and Wayfair are blocked too. Fixes: ScraperAPI fallback when a direct fetch is blocked (SCRAPER_API_KEY, free plan), and a "Save to Shortlist" bookmarklet that sends the page the browser already rendered (works on every store, including Home Depot).
- [x] **3. AI categorization** — Haiku prompt, taxonomy reuse, rooms seed, manual override, browse by category/room
- [x] **4. Browse UI** — category/room views, grid, item detail, status / both-like filters, price sort
- [x] **5. Shortlisting** — status, votes, comments
- [x] **6. Taxonomy management + polish** — Categories page (rename / move / merge, rooms add / rename / reorder / remove), home-screen app icon + manifest, totals per view, phone layout pass
- [x] **7. Compare** — side-by-side view of 2–4 items with their specs lined up; see §9
- [x] **8. Claude's take + What's new** — a short trade-off summary on the compare page, and a "since you last looked" strip on the home page; see §10

## 7. Out of scope (later)
WhatsApp forwarding, phone share-sheet (PWA share target), Amazon wishlist import,
price-drop tracking, budgets per room.

## 8. Still needed from you
1. The shared password (you'll set it yourself as an env var; I'll give you a one-line command to hash it).
2. An Anthropic API key (reuse the one from Yaadi/medsafe?) and a Neon account login for the new project.

## 9. Compare (phase 7, built 2026-12-11)

The point: once a type has a few candidates (three couches, two rugs), see them
side by side with the details that actually differ, and settle on one.

### How it works for you
1. **Pick what to compare.**
   - In any type view (e.g. Furniture → Couch), a **Compare** button opens all of
     them side by side (up to 4; with more, it takes the 4 that are hearted or
     shortlisted first, then newest).
   - Anywhere else, **Select** turns on checkboxes on the cards; a tray at the bottom
     shows "3 selected · Compare". Mixing types is allowed (couch vs. sectional).
2. **The compare view** (`/compare?ids=4,9,11`, so a comparison is a link you can
   send each other):
   - One column per item: photo, name, store, price, status, both hearts, note count.
   - Then the **spec rows** lined up across items: dimensions (W × D × H, plus the
     size that matters for that kind of thing, e.g. seat depth for a couch or 8 × 10 ft
     for a rug), material, color, and rating with review count. Rows where every item
     is the same are collapsed under "Same for all".
   - **Highlights** computed from the numbers, no AI: cheapest, smallest / largest,
     best rated.
   - Notes from both of you shown under each column, with the box to add one.
3. **Decide from there.** Heart and change status in place. **Pick this one** marks
   that item Shortlisted and leaves the others as they are.
4. **Phone:** two columns at a time with the row labels pinned; swipe for the rest.
   Laptop: up to 4 columns.

### Where the specs come from
Today only title, photo, price and a short description are kept, so specs need new
extraction:
- **At add time:** after fetching the page (direct, ScraperAPI, or the Save button's
  captured HTML), pull the spec text the stores already publish — JSON-LD
  `additionalProperty`, Amazon's "Product details" / "Technical details" tables,
  Wayfair's and Home Depot's spec tables, IKEA's measurements — trimmed to a few KB.
- **Claude Haiku normalizes** that text into a small, fixed-shape JSON: dimensions in
  inches, material, color, rating, review count, plus a few type-specific size
  extras such as "seat depth" or "rug size". This rides in the same
  call that already sorts the item, so it adds little time or cost.
- **Lining up across items:** Claude is shown the extras labels already used for each
  type and reuses them (like category names), so no compare-time call or cache is
  needed; the compare view matches rows by label.
- **Existing items** are not backfilled automatically. A new **Refresh details**
  button in the item window, or the Save button on the store page, fills them in on
  demand. For blocked stores, Refresh uses ScraperAPI credits; the Save button doesn't.
- Specs stay editable by hand, like everything else.

### Changes
- **DB:** `items.specs jsonb` (normalized), `items.spec_text text` (raw, trimmed, so
  specs can be re-derived without refetching) — migration 005.
- **API:** spec extraction (`server/extract/specs.py`) inside the existing add /
  capture / refetch paths; specs ride in the item list, and `PATCH /api/items/{id}`
  accepts hand-edited specs. No separate compare endpoint: the client builds the rows.
- **Frontend:** select mode + tray, Compare button on type views, `/compare` route,
  "Specs" section in the item window (view / edit).
- **Cost:** a few hundred extra Haiku tokens per item (well under a cent); no new
  services.

### Decisions (2026-12-11)
| Question | Decision |
|---|---|
| Details to line up | Dimensions (incl. type-specific size), material & color, rating & reviews. Not delivery / assembly / returns |
| "Pick this one" | Marks it Shortlisted only; the others are left alone |
| Items per comparison | Up to 4 (2 visible at a time on a phone) |
| Existing items | No automatic backfill; new items get specs on add, older ones via **Refresh details** or the Save button |

## 10. Claude's take + What's new (phase 8, built 2026-12-12)

### Claude's take (compare page)
A short card above the comparison: a few sentences on what actually separates the
items, using your notes and hearts as well as the specs. For example:
> The Petruna is the cheapest and smallest, but it seats two; Yogeeta's note says the
> nook is 84" wide, which rules out the Andover (84" W) without a gap. The Elvie is the
> middle ground: 75" wide, deepest seat (24"), but only 7 ratings so far. You've both
> hearted the Elvie.

- **What Claude sees:** each item's name, store, price, status, who hearted it, its
  type and room, its details (size, extras, material, color, rating), and every note
  with who wrote it.
- **Rules for Claude:** stick to what's there and say when something's missing (no
  invented specs or reviews); mention notes that bear on the choice (measurements,
  doubts); point out where you two disagree; no sales talk, and it never changes a
  status: picking stays with you.
- **When it runs:** automatically, the first time a set of items is compared ("Claude
  is thinking…" for a few seconds, while the rest of the page is already usable). The
  result is saved, so reopening the same comparison shows it instantly. When something it was based on changes (a price,
  details, a note, a heart, a status), the card says **"Out of date"** with an
  **Update** button.
- **Format:** the short paragraph (about 3–5 sentences) above the comparison, plus one
  line under each column: "Best if you want the deepest seat".
- **Model:** Claude Opus 5.5 (`claude-opus-5-5`), adaptive thinking at low effort,
  structured JSON output (`{summary, per_item: [{id, best_if}]}`), with the server-side
  fallback enabled in case a request is declined. About 1–2¢ per take, a few seconds;
  fits easily in one Vercel request. Model name in config so it can be swapped.
- **Changes (`server/takes.py`):** `compare_takes (key, fingerprint, take jsonb,
  created_by, created_at)`: one saved take per set (key = sorted ids), fingerprint =
  hash of everything Claude saw. `GET /api/compare/take?ids=…` returns the saved one and
  whether it's out of date, without calling Claude; `POST /api/compare/take {ids}`
  returns it if current, otherwise asks Claude and saves. The page re-checks after any
  change the server confirms. Deleting an item deletes takes that included it.
  Claude is told not to guess pronouns from names.

### What's new (home page)
A strip at the top, only when the other person has done something since you last
looked:
> **Yogeeta** added 3 items, hearted the rug and left a note on the sofa. · Show · Got it

- **What counts:** items the other person added, hearts, notes, and status changes
  (Shortlisted, Bought, Not this one). Your own actions never show. Things that were
  undone don't show either (a heart removed, an item deleted).
- **Wording:** written by the app, not by Claude, so it's instant and free. One item is
  named by its type ("the rug"); several become a count ("3 items"). Up to three
  phrases, then "and more".
- **Show** expands a list: each event with the item's thumbnail, who, what and when;
  tapping one opens the item.
- **"Since you last looked"** is stored per person in the database, so it's the same
  on the phone and the laptop. It resets only when you tap **Got it**. The very first
  visit starts from "now", so there's no flood of old activity.
- **New dots:** a small dot on any card with something new from the other person (added,
  hearted, a note, a status change) since you last opened that item. Opening the item
  clears its dot; **Got it** clears the strip but not the dots.
- **Changes:** two columns on items, `status_changed_by` and `status_changed_at`, set
  when the status changes; `person_seen (person, seen_at, first_seen_at)`;
  `item_seen (person, item_id, seen_at)` for the dots, set by
  `POST /api/items/{id}/seen` when an item is opened (`server/activity.py`).
  `GET /api/activity` returns the other person's events since your `seen_at` (built from
  `items.created_at`, `votes.created_at`, `comments.created_at` and the new status
  columns, so no separate event log) plus `new_item_ids` for the dots;
  `POST /api/activity/seen {as_of}` is Got it. Refreshed when the app regains focus and
  every 5 minutes. When a type would be ambiguous ("the couch" with two couches), the
  sentence uses a short item name instead.

### Decisions (2026-12-12)
| Question | Decision |
|---|---|
| Claude's take: when | Automatic the first time a set is compared; saved; "Out of date · Update" after changes |
| Model | Claude Opus 5.5 |
| Format | Short paragraph + one "Best if…" line per item |
| What's new: clearing | Only when you tap **Got it** |
| New dots | Yes, on cards with something new, until you open the item |
