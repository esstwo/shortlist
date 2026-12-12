"""What's new: the other person's activity since you last looked, and which items have
something new you haven't opened yet. Built from timestamps already on items, votes and
comments (plus who last changed a status), so there's no separate event log. Undone
things drop out on their own: a removed heart or a deleted item leaves no row."""

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, status
from pydantic import BaseModel

from server import db
from server.items import Person, _get

router = APIRouter(prefix="/api", tags=["activity"])

EVENTS = """
select e.kind, e.person, e.item_id, e.at, e.status, e.detail,
       i.title, i.image_url, c.name as type
from (
    select 'added' as kind, added_by as person, id as item_id, created_at as at,
           null as status, null as detail
      from items where added_by <> %(me)s and created_at > %(since)s
    union all
    select 'hearted', person, item_id, created_at, null, null
      from votes where person <> %(me)s and created_at > %(since)s
    union all
    select 'note', person, item_id, created_at, null, left(body, 140)
      from comments where person <> %(me)s and created_at > %(since)s
    union all
    select 'status', status_changed_by, id, status_changed_at, status, null
      from items
     where status_changed_by <> %(me)s and status_changed_at > %(since)s
       and status <> 'considering'
) e
join items i on i.id = e.item_id
left join categories c on c.id = i.category_id
order by e.at desc
limit 60
"""

# Items with something from someone else newer than when you last opened them (or than
# your first visit, so old activity doesn't all light up at once).
NEW_ITEMS = """
select i.id from items i
left join item_seen s on s.item_id = i.id and s.person = %(me)s
where greatest(%(first)s, coalesce(s.seen_at, '-infinity')) < greatest(
    case when i.added_by <> %(me)s then i.created_at end,
    case when i.status_changed_by <> %(me)s and i.status <> 'considering'
         then i.status_changed_at end,
    (select max(created_at) from votes v where v.item_id = i.id and v.person <> %(me)s),
    (select max(created_at) from comments c where c.item_id = i.id and c.person <> %(me)s))
"""


class Event(BaseModel):
    kind: Literal["added", "hearted", "note", "status"]
    person: str
    item_id: int
    at: datetime
    status: Literal["shortlisted", "purchased", "rejected"] | None
    detail: str | None  # the note, for notes
    title: str | None
    image_url: str | None
    type: str | None  # subcategory, e.g. "Couch"


class Activity(BaseModel):
    as_of: datetime  # pass back to /activity/seen
    since: datetime
    events: list[Event]
    new_item_ids: list[int]


class SeenIn(BaseModel):
    as_of: datetime


@router.get("/activity", response_model=Activity)
def activity(person: Person) -> Activity:
    with db.connect() as conn:
        seen = conn.execute(
            """insert into person_seen (person) values (%s)
               on conflict (person) do update set person = excluded.person
               returning seen_at, first_seen_at, now() as now""",
            (person,),
        ).fetchone()
        args = {"me": person, "since": seen["seen_at"], "first": seen["first_seen_at"]}
        events = conn.execute(EVENTS, args).fetchall()
        new_ids = [r["id"] for r in conn.execute(NEW_ITEMS, args)]
    return Activity(
        as_of=seen["now"],
        since=seen["seen_at"],
        events=[Event(**e) for e in events],
        new_item_ids=new_ids,
    )


@router.post("/activity/seen", status_code=status.HTTP_204_NO_CONTENT)
def mark_seen(body: SeenIn, person: Person) -> None:
    """Got it: clear the strip up to when it was loaded (anything newer still shows)."""
    with db.connect() as conn:
        conn.execute(
            """insert into person_seen (person, seen_at) values (%s, least(%s, now()))
               on conflict (person) do update
               set seen_at = greatest(person_seen.seen_at, excluded.seen_at)""",
            (person, body.as_of),
        )


@router.post("/items/{item_id}/seen", status_code=status.HTTP_204_NO_CONTENT)
def mark_item_seen(item_id: int, person: Person) -> None:
    """Opening an item clears its new dot."""
    with db.connect() as conn:
        _get(conn, item_id)  # 404 if it's gone
        conn.execute(
            """insert into item_seen (person, item_id) values (%s, %s)
               on conflict (person, item_id) do update set seen_at = now()""",
            (person, item_id),
        )
