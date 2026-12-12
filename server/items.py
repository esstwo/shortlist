"""Items: add from a URL (fetch + parse inline; serverless has no background work),
list, edit, delete, and re-fetch details."""

import logging
import zlib
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, HttpUrl

from server import db, extract
from server.auth import require_person
from server.categorize import clean_specs, enrich_item
from server.extract.fetch import is_private_host
from server.extract.parse import parse_product
from server.extract.urls import InvalidUrl
from server.taxonomy import assign, prune_categories

router = APIRouter(prefix="/api/items", tags=["items"])
log = logging.getLogger("shortlist.items")
Person = Annotated[str, Depends(require_person)]

ITEM_COLUMNS = """
    id, url, canonical_url, store, title, image_url, price::float8 as price, currency,
    description, category_id, room_id, categorized_by, status, fetch_status, added_by,
    created_at, updated_at, specs,
    (spec_text is not null and specs is null) as specs_pending,
    coalesce((select array_agg(v.person order by v.person) from votes v where v.item_id = items.id),
             '{}') as votes,
    (select count(*) from comments c where c.item_id = items.id)::int as comment_count
"""


class SpecExtra(BaseModel):
    label: str = Field(min_length=1, max_length=80)
    value: str = Field(min_length=1, max_length=80)


class Specs(BaseModel):
    """Comparable specs. Sizes in inches; rating out of 5."""

    width_in: float | None = Field(default=None, gt=0, lt=2000)
    depth_in: float | None = Field(default=None, gt=0, lt=2000)
    height_in: float | None = Field(default=None, gt=0, lt=2000)
    material: str | None = Field(default=None, max_length=80)
    color: str | None = Field(default=None, max_length=80)
    rating: float | None = Field(default=None, ge=0, le=5)
    review_count: int | None = Field(default=None, ge=0)
    extras: list[SpecExtra] = Field(default_factory=list, max_length=8)


class Item(BaseModel):
    id: int
    url: str
    canonical_url: str
    store: str | None
    title: str | None
    image_url: str | None
    price: float | None
    currency: str | None
    description: str | None
    category_id: int | None
    room_id: int | None
    categorized_by: Literal["ai", "manual"] | None
    status: Literal["considering", "shortlisted", "purchased", "rejected"]
    fetch_status: Literal["pending", "ok", "partial", "blocked"]
    added_by: str
    created_at: datetime
    updated_at: datetime
    votes: list[str]  # people who hearted it
    comment_count: int
    specs: Specs | None  # None = never derived; {} = derived but the page had none
    specs_pending: bool  # spec text saved, specs not derived yet (Claude hiccup)


class AddItemIn(BaseModel):
    url: str = Field(min_length=4, max_length=4000)


class UpdateItemIn(BaseModel):
    title: str | None = Field(default=None, max_length=300)
    image_url: HttpUrl | None = None
    price: Decimal | None = Field(default=None, ge=0, lt=10_000_000)
    store: str | None = Field(default=None, max_length=60)
    status: Literal["considering", "shortlisted", "purchased", "rejected"] | None = None
    # Manual filing. Sent together; any of them marks the item categorized_by='manual'.
    category: str | None = Field(default=None, max_length=40)
    subcategory: str | None = Field(default=None, max_length=40)
    room_id: int | None = None
    specs: Specs | None = None  # edited by hand


def _get(conn, item_id: int) -> Item:
    row = conn.execute(f"select {ITEM_COLUMNS} from items where id = %s", (item_id,)).fetchone()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Item not found")
    return Item(**row)


NEEDS_CLAUDE = "(categorized_by is null and title is not null) or (spec_text is not null and specs is null)"


def _categorized(item_id: int) -> Item:
    """Let Claude file the item and/or derive its specs if needed, then return it fresh."""
    with db.connect() as conn:
        needs = conn.execute(
            f"select {NEEDS_CLAUDE} as needs from items where id = %s", (item_id,)
        ).fetchone()
    if needs and needs["needs"]:
        enrich_item(item_id)
    with db.connect() as conn:
        return _get(conn, item_id)


def _duplicate(conn, canonical: str) -> None:
    row = conn.execute("select id, title from items where canonical_url = %s", (canonical,)).fetchone()
    if row:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            {"message": "Already on the list", "item_id": row["id"], "title": row["title"]},
        )


@router.get("", response_model=list[Item])
def list_items(_person: Person) -> list[Item]:
    with db.connect() as conn:
        rows = conn.execute(f"select {ITEM_COLUMNS} from items order by created_at desc").fetchall()
    return [Item(**r) for r in rows]


@router.post("", response_model=Item, status_code=status.HTTP_201_CREATED)
def add_item(body: AddItemIn, person: Person) -> Item:
    try:
        url = extract.clean_input_url(body.url)
    except InvalidUrl as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e)) from e
    if is_private_host(url):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "That link isn't a public website")

    # Cheap duplicate check before the slow fetch (catches exact re-pastes).
    with db.connect() as conn:
        _duplicate(conn, extract.canonical_url(url))

    info = extract.extract(url)  # slow part: no DB connection held meanwhile
    canonical = extract.canonical_url(info.final_url)

    with db.connect() as conn:
        _duplicate(conn, canonical)  # catches short links that resolved to a saved product
        row = conn.execute(
            f"""insert into items (url, canonical_url, store, title, image_url, price, currency,
                                   description, spec_text, fetch_status, added_by)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                returning {ITEM_COLUMNS}""",
            (
                url,
                canonical,
                info.store,
                info.title,
                info.image_url,
                info.price,
                info.currency or "USD",
                info.description,
                info.spec_text,
                info.fetch_status,
                person,
            ),
        ).fetchone()
    return _categorized(row["id"])


@router.patch("/{item_id}", response_model=Item)
def update_item(item_id: int, body: UpdateItemIn, person: Person) -> Item:
    changes = body.model_dump(exclude_unset=True)
    filing = {k: changes.pop(k) for k in ("category", "subcategory", "room_id") if k in changes}
    if "image_url" in changes and changes["image_url"] is not None:
        changes["image_url"] = str(changes["image_url"])
    if "specs" in changes:
        specs = body.specs.model_dump() if body.specs is not None else None
        changes["specs"] = Jsonb(clean_specs(specs)) if specs is not None else None
    with db.connect() as conn:
        _get(conn, item_id)  # 404 early
        if filing:
            room_id = filing.get("room_id")
            if (
                room_id is not None
                and not conn.execute("select 1 from rooms where id = %s", (room_id,)).fetchone()
            ):
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown room")
            assign(
                conn,
                item_id,
                filing.get("category"),
                filing.get("subcategory"),
                room_id,
                by="manual",
            )
        if "status" in changes:
            # Remember who changed it, for the other person's "What's new".
            conn.execute(
                "update items set status_changed_by = %s, status_changed_at = now() "
                "where id = %s and status is distinct from %s",
                (person, item_id, changes["status"]),
            )
        if changes:
            assignments = ", ".join(f"{col} = %s" for col in changes)
            conn.execute(
                f"update items set {assignments}, updated_at = now() where id = %s",
                (*changes.values(), item_id),
            )
            # Manually filled details graduate a partial/blocked item.
            conn.execute(
                "update items set fetch_status = 'ok' where id = %s and title is not null "
                "and image_url is not null and price is not null",
                (item_id,),
            )
    return _categorized(item_id)


@router.post("/{item_id}/refetch", response_model=Item)
def refetch_item(item_id: int, _person: Person) -> Item:
    with db.connect() as conn:
        item = _get(conn, item_id)
    info = extract.extract(item.url)
    with db.connect() as conn:
        # Only fill gaps; never overwrite something a person typed in. Specs are the
        # exception: fresh spec text from the page means deriving them again.
        conn.execute(
            """update items set
                 title = coalesce(title, %s), image_url = coalesce(image_url, %s),
                 price = coalesce(price, %s), description = coalesce(description, %s),
                 fetch_status = case when %s::text = 'blocked' then fetch_status else %s end,
                 spec_text = coalesce(%s, spec_text),
                 specs = case when %s::text is null then specs else null end,
                 updated_at = now()
               where id = %s""",
            (
                info.title,
                info.image_url,
                info.price,
                info.description,
                info.fetch_status,
                info.fetch_status,
                info.spec_text,
                info.spec_text,
                item_id,
            ),
        )
        conn.execute(
            "update items set fetch_status = 'ok' where id = %s and title is not null "
            "and image_url is not null and price is not null",
            (item_id,),
        )
    return _categorized(item_id)


@router.post("/categorize-pending")
def categorize_pending(_person: Person) -> dict:
    """Retry Claude for items still unsorted or with underived specs (e.g. after an API
    hiccup, or items added before sorting existed). Small batch to stay within one request."""
    with db.connect() as conn:
        ids = [
            r["id"]
            for r in conn.execute(
                f"select id from items where {NEEDS_CLAUDE} order by created_at desc limit 8"
            )
        ]
    done = sum(enrich_item(i) for i in ids)
    return {"categorized": done, "attempted": len(ids)}


@router.delete("/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_item(item_id: int, _person: Person) -> Response:
    with db.connect() as conn:
        deleted = conn.execute("delete from items where id = %s", (item_id,)).rowcount
        # Saved takes on comparisons that included it (key is the sorted ids, "3,9,12").
        conn.execute(
            "delete from compare_takes where %s = any(string_to_array(key, ',')::bigint[])",
            (item_id,),
        )
        prune_categories(conn)
    if not deleted:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Item not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------- browser button ("Save to Shortlist" bookmarklet) ----------
# The bookmarklet opens /capture in a new window and hands it the product page's HTML
# (as the person's own browser rendered it, so no store can block it). /capture gzips it
# and posts it here for a preview; the person confirms, then save-capture stores it.

MAX_CAPTURE_BYTES = 20 * 1024 * 1024


class CapturePreview(BaseModel):
    url: str
    store: str | None
    title: str | None
    image_url: str | None
    price: float | None
    currency: str | None
    description: str | None
    spec_text: str | None
    fetch_status: Literal["ok", "partial", "blocked"]
    existing_item_id: int | None


def _gunzip(data: bytes) -> str:
    d = zlib.decompressobj(wbits=16 + zlib.MAX_WBITS)
    try:
        out = d.decompress(data, MAX_CAPTURE_BYTES)
    except zlib.error as e:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Couldn't read the page") from e
    return out.decode("utf-8", errors="replace")


@router.post("/capture", response_model=CapturePreview)
async def capture(
    request: Request,
    _person: Person,
    x_capture_url: Annotated[str, Header()],
) -> CapturePreview:
    try:
        url = extract.clean_input_url(x_capture_url)
    except InvalidUrl as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e)) from e
    html = _gunzip(await request.body())
    info = parse_product(html, url)  # page HTML is parsed in memory and never stored
    log.info(
        "capture parsed: store=%s status=%s title=%s image=%s price=%s bytes=%d",
        info.store,
        info.fetch_status,
        bool(info.title),
        bool(info.image_url),
        info.price,
        len(html),
    )
    with db.connect() as conn:
        row = conn.execute(
            "select id from items where canonical_url = %s", (extract.canonical_url(url),)
        ).fetchone()
    return CapturePreview(
        url=url,
        store=info.store,
        title=info.title,
        image_url=info.image_url,
        price=float(info.price) if info.price is not None else None,
        currency=info.currency,
        description=info.description,
        spec_text=info.spec_text,
        fetch_status=info.fetch_status,
        existing_item_id=row["id"] if row else None,
    )


class SaveCaptureIn(BaseModel):
    url: str = Field(max_length=4000)
    title: str | None = Field(default=None, max_length=300)
    image_url: HttpUrl | None = None
    price: Decimal | None = Field(default=None, ge=0, lt=10_000_000)
    currency: str | None = Field(default="USD", max_length=3)
    store: str | None = Field(default=None, max_length=60)
    description: str | None = Field(default=None, max_length=1000)
    spec_text: str | None = Field(default=None, max_length=4000)


class SaveCaptureOut(BaseModel):
    item: Item
    created: bool


@router.post("/save-capture", response_model=SaveCaptureOut)
def save_capture(body: SaveCaptureIn, person: Person, response: Response) -> SaveCaptureOut:
    try:
        url = extract.clean_input_url(body.url)
    except InvalidUrl as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e)) from e
    canonical = extract.canonical_url(url)
    image = str(body.image_url) if body.image_url else None
    filled = sum(bool(x) for x in (body.title, image, body.price is not None))
    fetch_status = "ok" if filled == 3 else "partial" if filled else "blocked"

    with db.connect() as conn:
        existing = conn.execute("select id from items where canonical_url = %s", (canonical,)).fetchone()
        if existing:
            # Fill the gaps on the saved item; never overwrite what someone typed.
            conn.execute(
                """update items set
                     title = coalesce(title, %s), image_url = coalesce(image_url, %s),
                     price = coalesce(price, %s), description = coalesce(description, %s),
                     store = coalesce(store, %s),
                     spec_text = coalesce(%s, spec_text),
                     specs = case when %s::text is null then specs else null end,
                     updated_at = now()
                   where id = %s""",
                (
                    body.title,
                    image,
                    body.price,
                    body.description,
                    body.store,
                    body.spec_text,
                    body.spec_text,
                    existing["id"],
                ),
            )
            conn.execute(
                "update items set fetch_status = 'ok' where id = %s and title is not null "
                "and image_url is not null and price is not null",
                (existing["id"],),
            )
            item_id, created = existing["id"], False
        else:
            row = conn.execute(
                """insert into items (url, canonical_url, store, title, image_url, price,
                                      currency, description, spec_text, fetch_status, added_by)
                   values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) returning id""",
                (
                    url,
                    canonical,
                    body.store or extract.store_name(url),
                    body.title,
                    image,
                    body.price,
                    (body.currency or "USD").upper(),
                    body.description,
                    body.spec_text,
                    fetch_status,
                    person,
                ),
            ).fetchone()
            item_id, created = row["id"], True

    if created:
        response.status_code = status.HTTP_201_CREATED
    return SaveCaptureOut(item=_categorized(item_id), created=created)


# ---------- hearts ----------


@router.put("/{item_id}/vote", response_model=Item)
def vote(item_id: int, person: Person) -> Item:
    with db.connect() as conn:
        _get(conn, item_id)
        conn.execute(
            "insert into votes (item_id, person) values (%s, %s) on conflict do nothing",
            (item_id, person),
        )
        return _get(conn, item_id)


@router.delete("/{item_id}/vote", response_model=Item)
def unvote(item_id: int, person: Person) -> Item:
    with db.connect() as conn:
        conn.execute("delete from votes where item_id = %s and person = %s", (item_id, person))
        return _get(conn, item_id)


# ---------- notes ----------


class Comment(BaseModel):
    id: int
    item_id: int
    person: str
    body: str
    created_at: datetime


class CommentIn(BaseModel):
    body: str = Field(min_length=1, max_length=2000)


@router.get("/{item_id}/comments", response_model=list[Comment])
def list_comments(item_id: int, _person: Person) -> list[Comment]:
    with db.connect() as conn:
        rows = conn.execute(
            "select id, item_id, person, body, created_at from comments "
            "where item_id = %s order by created_at",
            (item_id,),
        ).fetchall()
    return [Comment(**r) for r in rows]


@router.post("/{item_id}/comments", response_model=Comment, status_code=status.HTTP_201_CREATED)
def add_comment(item_id: int, body: CommentIn, person: Person) -> Comment:
    text = body.body.strip()
    if not text:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Write something first")
    with db.connect() as conn:
        _get(conn, item_id)
        row = conn.execute(
            "insert into comments (item_id, person, body) values (%s, %s, %s) "
            "returning id, item_id, person, body, created_at",
            (item_id, person, text),
        ).fetchone()
    return Comment(**row)


@router.delete("/{item_id}/comments/{comment_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_comment(item_id: int, comment_id: int, person: Person) -> Response:
    with db.connect() as conn:
        row = conn.execute(
            "select person from comments where id = %s and item_id = %s", (comment_id, item_id)
        ).fetchone()
        if row is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Note not found")
        if row["person"] != person:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "You can only delete your own notes")
        conn.execute("delete from comments where id = %s", (comment_id,))
    return Response(status_code=status.HTTP_204_NO_CONTENT)
