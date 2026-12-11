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

## 7. Out of scope (later)
WhatsApp forwarding, phone share-sheet (PWA share target), Amazon wishlist import,
price-drop tracking, side-by-side compare, budgets per room.

## 8. Still needed from you
1. The shared password (you'll set it yourself as an env var; I'll give you a one-line command to hash it).
2. An Anthropic API key (reuse the one from Yaadi/medsafe?) and a Neon account login for the new project.
