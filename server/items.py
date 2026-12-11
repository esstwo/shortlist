"""Items: add from a URL (fetch + parse inline; serverless has no background work),
list, edit, delete, and re-fetch details."""

import logging
import zlib
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
from pydantic import BaseModel, Field, HttpUrl

from server import db, extract
from server.auth import require_person
from server.extract.fetch import is_private_host
from server.extract.parse import parse_product
from server.extract.urls import InvalidUrl

router = APIRouter(prefix="/api/items", tags=["items"])
log = logging.getLogger("shortlist.items")
Person = Annotated[str, Depends(require_person)]

ITEM_COLUMNS = """
    id, url, canonical_url, store, title, image_url, price::float8 as price, currency,
    description, category_id, room_id, status, fetch_status, added_by, created_at, updated_at
"""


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
    status: Literal["considering", "shortlisted", "purchased", "rejected"]
    fetch_status: Literal["pending", "ok", "partial", "blocked"]
    added_by: str
    created_at: datetime
    updated_at: datetime


class AddItemIn(BaseModel):
    url: str = Field(min_length=4, max_length=4000)


class UpdateItemIn(BaseModel):
    title: str | None = Field(default=None, max_length=300)
    image_url: HttpUrl | None = None
    price: Decimal | None = Field(default=None, ge=0, lt=10_000_000)
    store: str | None = Field(default=None, max_length=60)
    status: Literal["considering", "shortlisted", "purchased", "rejected"] | None = None


def _get(conn, item_id: int) -> Item:
    row = conn.execute(f"select {ITEM_COLUMNS} from items where id = %s", (item_id,)).fetchone()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Item not found")
    return Item(**row)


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
                                   description, fetch_status, added_by)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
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
                info.fetch_status,
                person,
            ),
        ).fetchone()
    return Item(**row)


@router.patch("/{item_id}", response_model=Item)
def update_item(item_id: int, body: UpdateItemIn, _person: Person) -> Item:
    changes = body.model_dump(exclude_unset=True)
    if "image_url" in changes and changes["image_url"] is not None:
        changes["image_url"] = str(changes["image_url"])
    with db.connect() as conn:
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
        return _get(conn, item_id)


@router.post("/{item_id}/refetch", response_model=Item)
def refetch_item(item_id: int, _person: Person) -> Item:
    with db.connect() as conn:
        item = _get(conn, item_id)
    info = extract.extract(item.url)
    with db.connect() as conn:
        # Only fill gaps; never overwrite something a person typed in.
        conn.execute(
            """update items set
                 title = coalesce(title, %s), image_url = coalesce(image_url, %s),
                 price = coalesce(price, %s), description = coalesce(description, %s),
                 fetch_status = case when %s::text = 'blocked' then fetch_status else %s end,
                 updated_at = now()
               where id = %s""",
            (
                info.title,
                info.image_url,
                info.price,
                info.description,
                info.fetch_status,
                info.fetch_status,
                item_id,
            ),
        )
        conn.execute(
            "update items set fetch_status = 'ok' where id = %s and title is not null "
            "and image_url is not null and price is not null",
            (item_id,),
        )
        return _get(conn, item_id)


@router.delete("/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_item(item_id: int, _person: Person) -> Response:
    with db.connect() as conn:
        deleted = conn.execute("delete from items where id = %s", (item_id,)).rowcount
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
                     store = coalesce(store, %s), updated_at = now()
                   where id = %s""",
                (body.title, image, body.price, body.description, body.store, existing["id"]),
            )
            conn.execute(
                "update items set fetch_status = 'ok' where id = %s and title is not null "
                "and image_url is not null and price is not null",
                (existing["id"],),
            )
            return SaveCaptureOut(item=_get(conn, existing["id"]), created=False)

        row = conn.execute(
            f"""insert into items (url, canonical_url, store, title, image_url, price, currency,
                                   description, fetch_status, added_by)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                returning {ITEM_COLUMNS}""",
            (
                url,
                canonical,
                body.store or extract.store_name(url),
                body.title,
                image,
                body.price,
                (body.currency or "USD").upper(),
                body.description,
                fetch_status,
                person,
            ),
        ).fetchone()
    response.status_code = status.HTTP_201_CREATED
    return SaveCaptureOut(item=Item(**row), created=True)
