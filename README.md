# Shortlist

A private app for two people to collect product links from any store, see them
auto-sorted by category and room with photo and price, and decide what to buy.
See [plan.md](plan.md) for the full design.

## Stack

- **Frontend:** React 19 + Vite + TypeScript, TanStack Router/Query, shadcn/ui + Tailwind v4 (`frontend/`)
- **Backend:** FastAPI (`server/`), exposed to Vercel as a Python function at `api/index.py`
- **Database:** Neon Postgres
- **Hosting:** one Vercel project. The SPA is served statically and `/api/*` is rewritten to the function (`vercel.json`)

## Local development

```bash
# one-time setup
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
npm ci --prefix frontend
cp .env.example .env          # then fill in DATABASE_URL, APP_PASSWORD_HASH, SESSION_SECRET
.venv/bin/python -m scripts.hash_password   # prints the hash for APP_PASSWORD_HASH
.venv/bin/python -m scripts.migrate         # apply SQL migrations in migrations/

# run (two terminals)
.venv/bin/uvicorn server.main:app --reload --port 8000
npm run dev --prefix frontend # http://localhost:5173 (proxies /api → :8000)
```

## Trying the extractor

```bash
.venv/bin/python -m scripts.try_extract "https://www.ikea.com/us/en/p/..."
```

## Checks

```bash
.venv/bin/pytest && .venv/bin/ruff check . && .venv/bin/ruff format --check .
npm run build --prefix frontend && npm run lint --prefix frontend
```
