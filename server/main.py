import logging
from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel

from server import activity, auth, db, items, takes, taxonomy

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
log = logging.getLogger("shortlist")

app = FastAPI(title="Shortlist API", docs_url="/api/docs", openapi_url="/api/openapi.json")
app.include_router(auth.router)
app.include_router(items.router)
app.include_router(taxonomy.router)
app.include_router(activity.router)
app.include_router(takes.router)


class Health(BaseModel):
    status: Literal["ok"]
    database: Literal["ok", "not_configured", "error"]


@app.get("/api/health", response_model=Health)
def health() -> Health:
    try:
        with db.connect() as conn:
            conn.execute("select 1")
        database = "ok"
    except db.DatabaseNotConfigured:
        database = "not_configured"
    except Exception:
        log.exception("database health check failed")
        database = "error"
    return Health(status="ok", database=database)
