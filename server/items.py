"""Items: add from a URL (fetch + parse inline; serverless has no background work),
list, edit, delete, and re-fetch details."""

from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field, HttpUrl

from server import db, extract
from server.auth import require_person
from server.extract.fetch import is_private_host
from server.extract.urls import InvalidUrl

router = APIRouter(prefix="/api/items", tags=["items"])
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
