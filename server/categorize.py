"""Ask Claude to file an item under Category -> Subcategory and a Room, and to turn the
spec text from its store page into comparable specs. One call does whichever is needed.

The taxonomy is AI-generated: Claude sees the existing tree and reuses it, creating a
new category only when nothing fits. Spec "extras" labels are reused the same way, so
the compare view can line them up. Failures never block adding an item; it just stays
unsorted / without specs and is retried later (POST /api/items/categorize-pending)."""

import json
import logging

import anthropic
from psycopg.types.json import Jsonb

from server import db
from server.config import get_settings
from server.taxonomy import assign, load_taxonomy, room_id_by_name

log = logging.getLogger("shortlist.categorize")

UNASSIGNED = "Unassigned"

SYSTEM = """You organize a couple's shared shopping list for furnishing and equipping their home.
For each product, choose:
- category: a broad top-level group, e.g. Furniture, Lighting, Rugs, Decor, Kitchen, Appliances, \
Bedding & Bath, Storage, Outdoor, Electronics, Tools & Hardware.
- subcategory: the specific kind of product, singular, e.g. Couch, Coffee Table, Floor Lamp, \
Area Rug, Bar Stool, Garage Cabinet.
- room: where it most likely goes, picked from the given list. For things used across rooms, \
use a whole-house room if the list has one; use "Unassigned" when there's no reasonable guess.

Reuse an existing category and subcategory, spelled exactly as listed, whenever one fits. Only \
invent a new one when none fits. Names are short (1-3 words) and in Title Case. A sofa, couch \
or sectional is the same subcategory; so are similar synonyms."""

SPECS_SYSTEM = """You turn the spec text from a product page into tidy, comparable specs:
- width_in, depth_in, height_in: the product's overall size in inches (convert: cm / 2.54, \
feet x 12), from the overall or assembled dimensions, not a part or the box. Width is side to \
side, depth front to back, height top to bottom. For a rug, put its two sides in width_in and \
depth_in and leave height_in null.
- material: the main material(s), short, e.g. "Chenille, solid wood legs".
- color: this listing's color, short.
- rating: the average star rating out of 5; review_count: how many ratings or reviews.
- extras: up to 4 other measurements that matter when choosing this kind of product, e.g. \
Seat depth, Seat height, Rug size, Mattress thickness, Number of shelves, Capacity. Short label, \
value with units. When a label already used for this kind of product means the same thing, \
reuse it exactly.
Use only what the text says. When it doesn't say, use null (or no extras). Never guess."""

SPECS_SCHEMA = {
    "type": "object",
    "properties": {
        "width_in": {"type": ["number", "null"]},
        "depth_in": {"type": ["number", "null"]},
        "height_in": {"type": ["number", "null"]},
        "material": {"type": ["string", "null"]},
        "color": {"type": ["string", "null"]},
        "rating": {"type": ["number", "null"]},
        "review_count": {"type": ["integer", "null"]},
        "extras": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"label": {"type": "string"}, "value": {"type": "string"}},
                "required": ["label", "value"],
                "additionalProperties": False,
            },
        },
    },
    "required": [
        "width_in",
        "depth_in",
        "height_in",
        "material",
        "color",
        "rating",
        "review_count",
        "extras",
    ],
    "additionalProperties": False,
}


def _client() -> anthropic.Anthropic | None:
    key = get_settings().anthropic_api_key
    return anthropic.Anthropic(api_key=key, timeout=20.0, max_retries=1) if key else None


def _schema(room_names: list[str] | None, want_specs: bool) -> dict:
    props: dict = {}
    if room_names is not None:
        props |= {
            "category": {"type": "string"},
            "subcategory": {"type": "string"},
            "room": {"type": "string", "enum": [*room_names, UNASSIGNED]},
        }
    if want_specs:
        props["specs"] = SPECS_SCHEMA
    return {
        "type": "object",
        "properties": props,
        "required": list(props),
        "additionalProperties": False,
    }


def extra_labels(conn) -> dict[str, list[str]]:
    """Spec extras labels already in use, by type (subcategory), for Claude to reuse."""
    rows = conn.execute(
        """select distinct c.name as type, e->>'label' as label
           from items i join categories c on c.id = i.category_id,
                jsonb_array_elements(coalesce(i.specs->'extras', '[]'::jsonb)) e
           order by 1, 2"""
    ).fetchall()
    labels: dict[str, list[str]] = {}
    for r in rows:
        labels.setdefault(r["type"], []).append(r["label"])
    return labels


def suggest(
    title: str | None,
    store: str | None,
    description: str | None,
    conn,
    *,
    want_category: bool = True,
    spec_text: str | None = None,
) -> dict | None:
    client = _client()
    if client is None or not (want_category or spec_text):
        return None
    product = f"Title: {title or 'unknown'}\nStore: {store or 'unknown'}"
    if description:
        product += f"\nDescription: {description[:500]}"
    parts, system, room_names = [], [], None
    if want_category:
        tax = load_taxonomy(conn)
        tree = {c.name: [s.name for s in c.subcategories] for c in tax.categories}
        room_names = [r.name for r in tax.rooms]
        system.append(SYSTEM)
        parts.append(
            f"Existing categories and their subcategories (may be empty):\n"
            f"{json.dumps(tree, ensure_ascii=False)}\n\nRooms: {json.dumps(room_names)}"
        )
    if spec_text:
        system.append(SPECS_SYSTEM)
        parts.append(
            "Spec labels already used, by kind of product (may be empty):\n"
            f"{json.dumps(extra_labels(conn), ensure_ascii=False)}"
        )
    parts.append(f"Product:\n{product}")
    if spec_text:
        parts.append(f"Spec text from the store page:\n{spec_text}")
    try:
        response = client.messages.create(
            model=get_settings().categorize_model,
            max_tokens=2048,
            system="\n\n".join(system),
            output_config={
                "effort": "low",
                "format": {"type": "json_schema", "schema": _schema(room_names, bool(spec_text))},
            },
            messages=[{"role": "user", "content": "\n\n".join(parts)}],
        )
    except anthropic.APIError as e:
        log.warning("categorize failed: %s", e.__class__.__name__)
        return None
    if response.stop_reason != "end_turn":
        log.warning("categorize stopped: %s", response.stop_reason)
        return None
    text = next((b.text for b in response.content if b.type == "text"), None)
    try:
        return json.loads(text) if text else None
    except json.JSONDecodeError:
        return None


def clean_specs(raw: dict | None) -> dict | None:
    """Keep Claude's specs within sane bounds before storing them."""
    if not isinstance(raw, dict):
        return None

    def num(v, hi):
        return round(float(v), 1) if isinstance(v, int | float) and 0 < v < hi else None

    def txt(v):
        return v.strip()[:80] if isinstance(v, str) and v.strip() else None

    extras = [
        {"label": txt(e.get("label")), "value": txt(e.get("value"))}
        for e in raw.get("extras") or []
        if isinstance(e, dict) and txt(e.get("label")) and txt(e.get("value"))
    ][:4]
    count = raw.get("review_count")
    return {
        "width_in": num(raw.get("width_in"), 2000),
        "depth_in": num(raw.get("depth_in"), 2000),
        "height_in": num(raw.get("height_in"), 2000),
        "material": txt(raw.get("material")),
        "color": txt(raw.get("color")),
        "rating": num(raw.get("rating"), 5.01),
        "review_count": count if isinstance(count, int) and count >= 0 else None,
        "extras": extras,
    }


def enrich_item(item_id: int) -> bool:
    """Sort the item (unless a person already did or it's sorted) and derive its specs (if
    there's new spec text), in one Claude call. Returns True if anything was saved."""
    with db.connect() as conn:
        item = conn.execute(
            "select title, store, description, categorized_by, spec_text, specs is null as no_specs "
            "from items where id = %s",
            (item_id,),
        ).fetchone()
        if not item:
            return False
        want_category = bool(item["title"]) and item["categorized_by"] is None
        spec_text = item["spec_text"] if item["no_specs"] else None
        if not (want_category or spec_text):
            return False
        result = suggest(
            item["title"],
            item["store"],
            item["description"],
            conn,
            want_category=want_category,
            spec_text=spec_text,
        )
        if not result:
            return False
        if want_category:
            room = result.get("room")
            assign(
                conn,
                item_id,
                result.get("category"),
                result.get("subcategory"),
                room_id_by_name(conn, room if room != UNASSIGNED else None),
                by="ai",
            )
            log.info(
                "categorized item=%s -> %s / %s / %s",
                item_id,
                result.get("category"),
                result.get("subcategory"),
                room,
            )
        if spec_text:
            specs = clean_specs(result.get("specs"))
            conn.execute("update items set specs = %s where id = %s", (Jsonb(specs or {}), item_id))
            log.info("specs item=%s fields=%d", item_id, sum(1 for v in (specs or {}).values() if v))
        return True
