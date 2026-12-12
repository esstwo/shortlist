# Shortlist

A private app for two people to collect product links from any store, see them
sorted by category and room with photo and price, and decide together what to buy.
See [plan.md](plan.md) for the original design.

- [Using it](#using-it)
- [Stack](#stack)
- [Setup](#setup)
- [Deploying to Vercel](#deploying-to-vercel)
- [Day-to-day maintenance](#day-to-day-maintenance)
- [Project layout](#project-layout)

## Using it

### Signing in
Enter the shared password, then pick who you are. The session lasts 30 days.
Five wrong passwords from one network lock it out for 15 minutes.

### Adding things
- **Paste a link.** Click **Add link** (on a phone, the round button at the bottom),
  or just paste a link anywhere on the home page. Shortlist fetches the photo, name
  and price. The same product twice is caught as a duplicate.
- **The Save button,** for stores that block Shortlist (Amazon, Wayfair, Home Depot):
  open **Save button** in the header and drag it to your bookmarks bar. On a product
  page, click it; it reads the page in your own browser, including the size or color
  you picked, and saves it.
- **By hand.** If details are missing, the card says **Add details**. Open it and fill
  them in, or click **Try again**.

### How things get sorted
Claude files each new item under a **category → type** (e.g. Furniture → Couch) and a
**room**, reusing the names you already have. Change any of it in the item's
**Filed under** section; Claude never overrides a manual change.

The **Categories** page (tag icon in the header) is for tidying up:
- Click a name to rename it. Giving it the name of an existing one merges the two.
- **Move…** puts a type under another category, or merges it into another type.
- **Merge into…** folds a whole category into another.
- Rooms can be added, renamed, reordered and removed. Removing a room keeps its items,
  with no room.

### Deciding together
- **Status:** Considering → Shortlisted → Bought, or Not this one. Set it at the top
  of the item window.
- **Hearts:** each of you has one per item. When you both heart something it gets a
  pink outline and a **Both** badge.
- **Notes:** a thread at the bottom of each item (Enter to send, Shift+Enter for a new
  line). You can delete only your own.

### Browsing
- **By category / By room** switch, with a sidebar on a laptop and chips on a phone.
- **Filters:** Still deciding (the default: Considering + Shortlisted), Shortlisted,
  Bought, Not this one, Everything, plus **We both like**.
- **Sort** by newest or price. The heading shows the count and total price of what's
  in view.
- Filters live in the page address, so a view like "Living room, both like" can be
  bookmarked.

### Comparing
- In a type view (e.g. Furniture → Couch), **Compare** opens up to 4 of them side by
  side, hearted and shortlisted ones first. Anywhere else, **Select to compare**, tap
  2–4 cards, then **Compare**.
- Rows line up price, hearts, status, size (W × D × H in), type-specific measurements
  like seat depth, material, color and rating, with **Cheapest**, **Smallest /
  Largest** and **Best rated** marked. Rows that are the same for all are folded away.
- **Pick this one** shortlists that item and leaves the others alone. Each comparison
  has its own link you can send.
- Details are read from the store page when an item is added. For items saved earlier,
  or if something's missing, use **Refresh details** in the item window (or the Save
  button on the store page), or edit them by hand under **Details**.

### Claude's take and What's new
- The first time a set of items is compared, **Claude's take** appears above the
  comparison: a few sentences on the real trade-offs, using details, hearts and your
  notes, plus a "Best if…" line per item. It's saved; when a price, note, heart or status
  changes it says **Out of date**, and **Update** asks again.
- At the top of the list, **What's new** sums up what the other person did since you last
  looked (added, hearted, notes, status changes). **Show** lists each one; **Got it**
  clears it. Cards with something new get a dot until you open them.

### On a phone
Open the site and add it to your home screen (iPhone: Share → Add to Home Screen;
Android: ⋮ → Add to Home screen). It opens full-screen like an app. On iPhone the
home-screen app has its own login, so you sign in once more there. Add it from the
production site, not a preview link.

## Stack

- **Frontend:** React 19, Vite, TypeScript, TanStack Router + Query, shadcn/ui,
  Tailwind v4 (`frontend/`)
- **Backend:** FastAPI (`server/`), run on Vercel as one Python function (`api/index.py`)
- **Database:** Neon Postgres
- **AI sorting:** Claude Haiku 5.5 via the Anthropic API
- **Blocked-store fallback:** ScraperAPI (optional)
- **Hosting:** one Vercel project; the built SPA is served statically and `/api/*` is
  rewritten to the function (`vercel.json`)

## Setup

Needs Python 3.12 and Node 20+.

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
npm ci --prefix frontend
cp .env.example .env
```

Fill in `.env`:

| Variable | What it is | Where it comes from |
|---|---|---|
| `DATABASE_URL` | Neon **pooled** connection string | Neon → Dashboard → Connect → Pooled connection |
| `APP_PASSWORD_HASH` | bcrypt hash of the shared password | `.venv/bin/python -m scripts.hash_password`; paste in single quotes |
| `SESSION_SECRET` | Signs the session cookie | `python3 -c "import secrets; print(secrets.token_urlsafe(48))"` |
| `PEOPLE` | The names offered after login | e.g. `Sumedh,Yogeeta` |
| `COOKIE_SECURE` | `false` for local http only | Leave unset on Vercel |
| `ANTHROPIC_API_KEY` | Claude, for sorting | platform.claude.com → API Keys |
| `SCRAPER_API_KEY` | Optional; used only when a store blocks the direct fetch | scraperapi.com (free plan: 1,000 credits/month) |

Then create the tables and run both halves (two terminals):

```bash
.venv/bin/python -m scripts.migrate                   # applies migrations/*.sql; safe to re-run
.venv/bin/uvicorn server.main:app --reload --port 8000
npm run dev --prefix frontend                          # http://localhost:5173, proxies /api → :8000
```

> **Local, previews and production share one Neon database** with your real items.
> Test with clearly marked items and delete them afterwards; never truncate tables.

Without `ANTHROPIC_API_KEY` items are saved but not sorted; without
`SCRAPER_API_KEY`, blocked stores just come back with missing details.

## Deploying to Vercel

1. Import the GitHub repo as a Vercel project. `vercel.json` sets the build, the
   `/api` rewrite and the region (`cle1`, next to Neon's `us-east-2`; keep them close,
   every request talks to the database).
2. In **Settings → Environment Variables**, add `DATABASE_URL`, `APP_PASSWORD_HASH`,
   `SESSION_SECRET`, `PEOPLE`, `ANTHROPIC_API_KEY` and (optionally) `SCRAPER_API_KEY`
   for **Production and Preview**. Don't set `COOKIE_SECURE`.
3. Run new migrations from your machine before deploying code that needs them
   (`python -m scripts.migrate` against the same `DATABASE_URL`).
4. Every pushed branch gets a preview URL; `main` is production.

**Don't add a `pyproject.toml` at the repo root.** Vercel would read Python
dependencies from it instead of `requirements.txt` and the function would fail with
`No module named 'fastapi'`. Tool settings live in `ruff.toml` and `pytest.ini`.

## Day-to-day maintenance

- **Change the password:** run `scripts.hash_password`, update `APP_PASSWORD_HASH` in
  `.env` and Vercel, and redeploy. Everyone is signed out.
- **Rotate the database password:** Neon → Branches → main → Roles → neondb_owner →
  Reset password, then update `DATABASE_URL` in `.env` and Vercel and redeploy.
- **Something didn't fetch:** Vercel → Logs shows `direct fetch blocked: store=… reason=…`,
  then `scraper fallback: …` or `scraper fallback failed: …`. Save-button captures log
  `capture parsed: …` with what was found.
- **Something didn't get sorted:** look for `categorize failed` in the logs (usually a
  missing or invalid `ANTHROPIC_API_KEY`). Unsorted items are retried the next time
  the home page loads.
- **Costs:** Neon and Vercel free tiers; Claude Haiku costs a fraction of a cent per
  item; ScraperAPI's free plan covers ~200 Amazon or ~1,000 other blocked links a month.

## Project layout

```
api/index.py          Vercel entry point (imports server.main:app)
server/
  main.py             FastAPI app, /api/health
  auth.py             password login, person picker, session cookie, rate limit
  items.py            items, hearts, notes, Save-button capture
  taxonomy.py         categories, types, rooms: read, rename, move, merge
  categorize.py       Claude sorting
  extract/            URL cleanup, fetching (with ScraperAPI fallback), page parsing
migrations/           SQL, applied in order by scripts/migrate.py
scripts/              migrate, hash_password, try_extract
frontend/src/
  routes/             login, home (_app/index), categories, save-button, capture popup
  components/         item cards and dialog, browse nav and filters, shadcn/ui
  lib/                API client, queries and helpers
tests/                pytest (no database needed)
```

### Checks

```bash
.venv/bin/pytest && .venv/bin/ruff check . && .venv/bin/ruff format --check .
npm run build --prefix frontend && npm run lint --prefix frontend
```

### Trying the extractor on one link

```bash
.venv/bin/python -m scripts.try_extract "https://www.ikea.com/us/en/p/..."
```
