"""Claude's take on a comparison: a few sentences on what actually separates the items,
using their details, hearts and notes, plus one "Best if…" line per item.

Takes are saved per set of items. Each carries a fingerprint of everything Claude saw,
so when a price, detail, note, heart or status changes the page can say "Out of date"
instead of silently showing a stale take (and without calling Claude on every visit)."""

import hashlib
import json
import logging
import re
from datetime import datetime

import anthropic
from fastapi import APIRouter, HTTPException, Query, status
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

from server import db
from server.config import get_settings
from server.items import Person

router = APIRouter(prefix="/api/compare", tags=["compare"])
log = logging.getLogger("shortlist.takes")

MAX_ITEMS = 4
STATUS_LABEL = {
    "considering": "still deciding",
    "shortlisted": "shortlisted",
    "purchased": "bought",
    "rejected": "ruled out",
}

SYSTEM = """You help {people}, a couple furnishing their home, choose between products \
they are comparing side by side. Write a short take on what actually separates them.

- summary: 3 to 5 plain sentences. Lead with the trade-offs that matter for this kind of \
product: price, size, materials, rating and how many ratings it rests on. Bring in their \
notes when they bear on the choice (measurements, doubts, preferences) and say whose note it \
is. If they disagree (one hearted an item and the other didn't, or their notes pull different \
ways), say so plainly. When something important is missing, such as no size or no ratings, \
say that instead of guessing.
- per_item: one line per item, under 12 words, starting with "Best if", e.g. "Best if you \
want the deepest seat".

Call each item by a short name (brand or a distinctive word from its title), not the full \
listing title, and the people by name; don't guess their pronouns from their names (repeat \
the name or use "they"). Use only the data given: no outside facts about brands \
or stores, and no invented specs or reviews. You can say which item fits what they've said \
they want, but leave the decision to them. No sales talk, no headings, no lists."""

SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"},
        "per_item": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"id": {"type": "integer"}, "best_if": {"type": "string"}},
                "required": ["id", "best_if"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["summary", "per_item"],
    "additionalProperties": False,
}


class PerItem(BaseModel):
    id: int
    best_if: str


class TakeBody(BaseModel):
    summary: str
    per_item: list[PerItem]


class Take(BaseModel):
    take: TakeBody | None
    stale: bool  # something Claude saw has changed since
    created_by: str | None
    created_at: datetime | None


class TakeIn(BaseModel):
    ids: list[int] = Field(min_length=2, max_length=MAX_ITEMS)


def parse_ids(raw: str) -> list[int]:
    ids: list[int] = []
    for part in raw.split(","):
        if part.strip().isdigit() and int(part) not in ids:
            ids.append(int(part))
    return sorted(ids[:MAX_ITEMS])


def _key(ids: list[int]) -> str:
    return ",".join(str(i) for i in sorted(ids))


def context(conn, ids: list[int]) -> list[dict]:
    """Everything Claude sees about the items, in a stable order (it's also hashed)."""
    rows = conn.execute(
        """select i.id, i.title, i.store, i.price::float8 as price, i.status, i.specs,
                  sub.name as type, r.name as room,
                  coalesce((select array_agg(v.person order by v.person) from votes v
                            where v.item_id = i.id), '{}') as hearted_by,
                  coalesce((select json_agg(json_build_object('by', c.person, 'note', c.body)
                                            order by c.created_at, c.id)
                            from comments c where c.item_id = i.id), '[]') as notes
           from items i
           left join categories sub on sub.id = i.category_id
           left join rooms r on r.id = i.room_id
           where i.id = any(%s) order by i.id""",
        (ids,),
    ).fetchall()
    items = []
    for r in rows:
        specs = r["specs"] or {}
        details = {k: v for k, v in specs.items() if v not in (None, [], "")}
        items.append(
            {
                "id": r["id"],
                # Older Wayfair names end in "& Reviews"; it's not part of the name.
                "title": re.sub(r"\s*&\s*Reviews$", "", r["title"] or "(no name)"),
                "store": r["store"],
                "price_usd": r["price"],
                "status": STATUS_LABEL[r["status"]],
                "type": r["type"],
                "room": r["room"],
                "hearted_by": r["hearted_by"],
                "details": details or None,
                "notes": r["notes"],
            }
        )
    return items


def fingerprint(items: list[dict]) -> str:
    return hashlib.sha256(json.dumps(items, sort_keys=True, default=str).encode()).hexdigest()[:32]


def ask_claude(items: list[dict], people: list[str]) -> TakeBody:
    settings = get_settings()
    if not settings.anthropic_api_key:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Claude isn't set up")
    client = anthropic.Anthropic(api_key=settings.anthropic_api_key, timeout=50.0, max_retries=0)
    try:
        response = client.beta.messages.create(
            model=settings.take_model,
            max_tokens=4096,
            thinking={"type": "adaptive"},
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
            # If the request is declined, the API retries on a suitable model by itself.
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            system=SYSTEM.format(people=" and ".join(people)),
            messages=[
                {
                    "role": "user",
                    "content": "The items they're comparing:\n"
                    + json.dumps(items, ensure_ascii=False, indent=1),
                }
            ],
        )
    except anthropic.APIError as e:
        log.warning("take failed: %s %s", e.__class__.__name__, getattr(e, "message", ""))
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Claude couldn't be reached") from e
    if response.stop_reason != "end_turn":
        log.warning("take stopped: %s", response.stop_reason)
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Claude couldn't write a take for these")
    text = next((b.text for b in response.content if b.type == "text"), "")
    try:
        take = TakeBody.model_validate_json(text)
    except ValueError as e:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Claude's answer didn't come through") from e
    known = {i["id"] for i in items}
    take.per_item = [p for p in take.per_item if p.id in known]
    log.info(
        "take items=%s in=%s out=%s",
        sorted(known),
        response.usage.input_tokens,
        response.usage.output_tokens,
    )
    return take


def _load(conn, ids: list[int]) -> tuple[list[dict], dict | None]:
    """The items as Claude would see them, and the saved take for them (if any)."""
    items = context(conn, ids)
    if len(items) < 2:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Compare needs at least 2 items")
    row = conn.execute(
        "select fingerprint, take, created_by, created_at from compare_takes where key = %s",
        (_key([i["id"] for i in items]),),
    ).fetchone()
    return items, row


@router.get("/take", response_model=Take)
def get_take(_person: Person, ids: str = Query(max_length=200)) -> Take:
    """The saved take for these items, if any; never calls Claude."""
    with db.connect() as conn:
        items, row = _load(conn, parse_ids(ids))
    if row is None:
        return Take(take=None, stale=False, created_by=None, created_at=None)
    return Take(
        take=TakeBody(**row["take"]),
        stale=row["fingerprint"] != fingerprint(items),
        created_by=row["created_by"],
        created_at=row["created_at"],
    )


@router.post("/take", response_model=Take)
def make_take(body: TakeIn, person: Person) -> Take:
    """Return the saved take if it's still current; otherwise ask Claude and save it."""
    with db.connect() as conn:
        items, row = _load(conn, sorted(set(body.ids)))
    fp = fingerprint(items)
    if row is not None and row["fingerprint"] == fp:
        return Take(
            take=TakeBody(**row["take"]),
            stale=False,
            created_by=row["created_by"],
            created_at=row["created_at"],
        )
    take = ask_claude(items, get_settings().people_list)  # slow: no DB connection held
    with db.connect() as conn:
        saved = conn.execute(
            """insert into compare_takes (key, fingerprint, take, created_by)
               values (%s, %s, %s, %s)
               on conflict (key) do update set fingerprint = excluded.fingerprint,
                 take = excluded.take, created_by = excluded.created_by, created_at = now()
               returning created_by, created_at""",
            (_key([i["id"] for i in items]), fp, Jsonb(take.model_dump()), person),
        ).fetchone()
    return Take(take=take, stale=False, **saved)
