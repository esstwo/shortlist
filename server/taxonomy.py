"""Categories (two levels) and rooms: reading the tree, find-or-create, and assigning."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from server import db
from server.auth import require_person

router = APIRouter(prefix="/api/taxonomy", tags=["taxonomy"])


class Subcategory(BaseModel):
    id: int
    name: str
    count: int


class Category(BaseModel):
    id: int
    name: str
    count: int  # items directly in it + in its subcategories
    subcategories: list[Subcategory]


class Room(BaseModel):
    id: int
    name: str
    count: int


class Taxonomy(BaseModel):
    categories: list[Category]
    rooms: list[Room]


def load_taxonomy(conn) -> Taxonomy:
    rows = conn.execute(
        """select c.id, c.name, c.parent_id, count(i.id) as n
           from categories c left join items i on i.category_id = c.id
           group by c.id order by lower(c.name)"""
    ).fetchall()
    tops = {
        r["id"]: Category(id=r["id"], name=r["name"], count=r["n"], subcategories=[])
        for r in rows
        if r["parent_id"] is None
    }
    for r in rows:
        if r["parent_id"] is not None and r["parent_id"] in tops:
            top = tops[r["parent_id"]]
            top.subcategories.append(Subcategory(id=r["id"], name=r["name"], count=r["n"]))
            top.count += r["n"]
    rooms = conn.execute(
        """select r.id, r.name, count(i.id) as n from rooms r
           left join items i on i.room_id = r.id group by r.id order by r.sort_order, r.name"""
    ).fetchall()
    return Taxonomy(
        categories=sorted(tops.values(), key=lambda c: c.name.lower()),
        rooms=[Room(id=r["id"], name=r["name"], count=r["n"]) for r in rooms],
    )


@router.get("", response_model=Taxonomy)
def get_taxonomy(_person: Annotated[str, Depends(require_person)]) -> Taxonomy:
    with db.connect() as conn:
        return load_taxonomy(conn)


def _clean_name(name: str) -> str:
    name = " ".join(name.split())[:40]
    return name[:1].upper() + name[1:] if name else name


def find_or_create_category(conn, name: str, parent_id: int | None) -> int:
    name = _clean_name(name)
    conn.execute(
        "insert into categories (name, parent_id) values (%s, %s) "
        "on conflict (coalesce(parent_id, 0), lower(name)) do nothing",
        (name, parent_id),
    )
    row = conn.execute(
        "select id from categories where coalesce(parent_id, 0) = coalesce(%s, 0) "
        "and lower(name) = lower(%s)",
        (parent_id, name),
    ).fetchone()
    return row["id"]


def room_id_by_name(conn, name: str | None) -> int | None:
    if not name:
        return None
    row = conn.execute("select id from rooms where lower(name) = lower(%s)", (name,)).fetchone()
    return row["id"] if row else None


def assign(
    conn,
    item_id: int,
    category: str | None,
    subcategory: str | None,
    room_id: int | None,
    by: Literal["ai", "manual"],
) -> None:
    category_id = None
    if category and category.strip():
        category_id = find_or_create_category(conn, category, None)
        if subcategory and subcategory.strip():
            category_id = find_or_create_category(conn, subcategory, category_id)
    conn.execute(
        "update items set category_id = %s, room_id = %s, categorized_by = %s, updated_at = now() "
        "where id = %s",
        (category_id, room_id, by, item_id),
    )
    prune_categories(conn)


def prune_categories(conn) -> None:
    """Drop categories nobody uses any more (after a move or delete), keeping the tree tidy."""
    conn.execute(
        """delete from categories c where parent_id is not null
             and not exists (select 1 from items i where i.category_id = c.id)"""
    )
    conn.execute(
        """delete from categories c where parent_id is null
             and not exists (select 1 from items i where i.category_id = c.id)
             and not exists (select 1 from categories s where s.parent_id = c.id)"""
    )
