"""Ask Claude to file an item under Category -> Subcategory and a Room.

The taxonomy is AI-generated: Claude sees the existing tree and reuses it, creating a
new category only when nothing fits. Failures never block adding an item; the item just
stays uncategorized and is retried later (POST /api/items/categorize-pending)."""

import json
import logging

import anthropic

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


def _client() -> anthropic.Anthropic | None:
    key = get_settings().anthropic_api_key
    return anthropic.Anthropic(api_key=key, timeout=20.0, max_retries=1) if key else None


def _schema(room_names: list[str]) -> dict:
    return {
        "type": "object",
        "properties": {
            "category": {"type": "string"},
            "subcategory": {"type": "string"},
            "room": {"type": "string", "enum": [*room_names, UNASSIGNED]},
        },
        "required": ["category", "subcategory", "room"],
        "additionalProperties": False,
    }


def suggest(title: str, store: str | None, description: str | None, conn) -> dict | None:
    client = _client()
    if client is None:
        return None
    tax = load_taxonomy(conn)
    tree = {c.name: [s.name for s in c.subcategories] for c in tax.categories}
    room_names = [r.name for r in tax.rooms]
    product = f"Title: {title}\nStore: {store or 'unknown'}"
    if description:
        product += f"\nDescription: {description[:500]}"
    prompt = (
        f"Existing categories and their subcategories (may be empty):\n"
        f"{json.dumps(tree, ensure_ascii=False)}\n\nRooms: {json.dumps(room_names)}\n\n"
        f"Product:\n{product}"
    )
    try:
        response = client.messages.create(
            model=get_settings().categorize_model,
            max_tokens=2048,
            system=SYSTEM,
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": _schema(room_names)}},
            messages=[{"role": "user", "content": prompt}],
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


def categorize_item(item_id: int) -> bool:
    """Categorize one item unless a person already did. Returns True if assigned."""
    with db.connect() as conn:
        item = conn.execute(
            "select title, store, description, categorized_by from items where id = %s", (item_id,)
        ).fetchone()
        if not item or not item["title"] or item["categorized_by"] == "manual":
            return False
        result = suggest(item["title"], item["store"], item["description"], conn)
        if not result:
            return False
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
        return True
