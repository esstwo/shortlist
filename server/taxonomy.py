"""Categories (two levels) and rooms: reading the tree, find-or-create, and assigning."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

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


Person = Annotated[str, Depends(require_person)]


@router.get("", response_model=Taxonomy)
def get_taxonomy(_person: Person) -> Taxonomy:
    with db.connect() as conn:
        return load_taxonomy(conn)


# ---------- managing categories ----------


class CategoryChange(BaseModel):
    """Rename, and/or (for a type) move it under another category. Name clashes merge."""

    name: str | None = Field(default=None, min_length=1, max_length=40)
    parent_id: int | None = None


class MergeIn(BaseModel):
    into_id: int


class ChangeOut(BaseModel):
    taxonomy: Taxonomy
    merged_into: str | None = None  # set when the change folded it into an existing one


def _category(conn, category_id: int) -> dict:
    row = conn.execute("select id, name, parent_id from categories where id = %s", (category_id,)).fetchone()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Category not found")
    return row


def _sibling(conn, name: str, parent_id: int | None, not_id: int) -> dict | None:
    return conn.execute(
        "select id, name, parent_id from categories where coalesce(parent_id, 0) = coalesce(%s, 0) "
        "and lower(name) = lower(%s) and id <> %s",
        (parent_id, name, not_id),
    ).fetchone()


def merge_category(conn, src_id: int, dst_id: int) -> None:
    """Fold src into dst: its items, and (for top-level categories) its types."""
    if src_id == dst_id:
        return
    for sub in conn.execute("select id, name from categories where parent_id = %s", (src_id,)).fetchall():
        clash = _sibling(conn, sub["name"], dst_id, sub["id"])
        if clash:
            merge_category(conn, sub["id"], clash["id"])
        else:
            conn.execute("update categories set parent_id = %s where id = %s", (dst_id, sub["id"]))
    conn.execute(
        "update items set category_id = %s, updated_at = now() where category_id = %s",
        (dst_id, src_id),
    )
    conn.execute("delete from categories where id = %s", (src_id,))


@router.patch("/categories/{category_id}", response_model=ChangeOut)
def change_category(category_id: int, body: CategoryChange, _person: Person) -> ChangeOut:
    with db.connect() as conn:
        cat = _category(conn, category_id)
        parent_id = cat["parent_id"]
        if "parent_id" in body.model_fields_set and body.parent_id != cat["parent_id"]:
            if cat["parent_id"] is None or body.parent_id is None:
                raise HTTPException(
                    status.HTTP_422_UNPROCESSABLE_ENTITY,
                    "Only a type can move, and only under another category",
                )
            new_parent = _category(conn, body.parent_id)
            if new_parent["parent_id"] is not None:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Pick a category")
            parent_id = new_parent["id"]
        name = _clean_name(body.name) if body.name else cat["name"]
        if not name:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Name can't be empty")

        merged_into = None
        clash = _sibling(conn, name, parent_id, category_id)
        if clash:
            merge_category(conn, category_id, clash["id"])
            merged_into = clash["name"]
        else:
            conn.execute(
                "update categories set name = %s, parent_id = %s where id = %s",
                (name, parent_id, category_id),
            )
        prune_categories(conn)
        return ChangeOut(taxonomy=load_taxonomy(conn), merged_into=merged_into)


@router.post("/categories/{category_id}/merge", response_model=ChangeOut)
def merge(category_id: int, body: MergeIn, _person: Person) -> ChangeOut:
    with db.connect() as conn:
        src, dst = _category(conn, category_id), _category(conn, body.into_id)
        if src["id"] == dst["id"]:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "That's the same one")
        if (src["parent_id"] is None) != (dst["parent_id"] is None):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                "Merge a category into a category, or a type into a type",
            )
        merge_category(conn, src["id"], dst["id"])
        prune_categories(conn)
        return ChangeOut(taxonomy=load_taxonomy(conn), merged_into=dst["name"])


# ---------- managing rooms ----------


class RoomIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)


class RoomOrderIn(BaseModel):
    ids: list[int]


def _room_name(name: str) -> str:
    name = _clean_name(name)
    if not name:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Name can't be empty")
    return name


def _room_clash(conn, name: str, not_id: int = 0) -> None:
    if conn.execute(
        "select 1 from rooms where lower(name) = lower(%s) and id <> %s", (name, not_id)
    ).fetchone():
        raise HTTPException(status.HTTP_409_CONFLICT, f"There's already a room called {name}")


@router.post("/rooms", response_model=Taxonomy, status_code=status.HTTP_201_CREATED)
def add_room(body: RoomIn, _person: Person) -> Taxonomy:
    name = _room_name(body.name)
    with db.connect() as conn:
        _room_clash(conn, name)
        conn.execute(
            "insert into rooms (name, sort_order) "
            "values (%s, (select coalesce(max(sort_order), 0) + 10 from rooms))",
            (name,),
        )
        return load_taxonomy(conn)


@router.patch("/rooms/{room_id}", response_model=Taxonomy)
def rename_room(room_id: int, body: RoomIn, _person: Person) -> Taxonomy:
    name = _room_name(body.name)
    with db.connect() as conn:
        _room_clash(conn, name, room_id)
        if conn.execute("update rooms set name = %s where id = %s", (name, room_id)).rowcount == 0:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Room not found")
        return load_taxonomy(conn)


@router.put("/rooms/order", response_model=Taxonomy)
def reorder_rooms(body: RoomOrderIn, _person: Person) -> Taxonomy:
    with db.connect() as conn:
        for i, room_id in enumerate(body.ids):
            conn.execute("update rooms set sort_order = %s where id = %s", ((i + 1) * 10, room_id))
        return load_taxonomy(conn)


@router.delete("/rooms/{room_id}", response_model=Taxonomy)
def delete_room(room_id: int, _person: Person) -> Taxonomy:
    """Items in the room stay, with no room."""
    with db.connect() as conn:
        if conn.execute("delete from rooms where id = %s", (room_id,)).rowcount == 0:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Room not found")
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
