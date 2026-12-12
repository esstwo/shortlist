"""Collect the spec text a product page already publishes (dimensions, materials,
colors, rating), as short "Label: value" lines.

This is raw material only: Claude turns it into tidy, comparable specs later
(server/categorize.py). Order of the lines = order of trust, and the whole thing is
capped so it stays cheap to store and to send."""

import json
import re

from bs4 import BeautifulSoup

MAX_CHARS = 3500
MAX_LINE = 240
STRIP = " :" + chr(0x200E) + chr(0x200F)  # spaces, colons, and Amazon's invisible LTR/RTL marks
# Labels that never help choose between products.
NOISE = re.compile(
    r"warranty|imported|verified|certif|care|commercial|country|supplier|part number|"
    r"asin|upc|model number|manufacturer|date first|best sellers",
    re.I,
)


def _text(el) -> str:
    return re.sub(r"\s+", " ", el.get_text(" ")).strip()


class _Lines:
    def __init__(self) -> None:
        self.lines: list[str] = []
        self.seen: set[str] = set()
        self.size = 0

    def add(self, label: str | None, value: str | None) -> None:
        label = re.sub(r"\s+", " ", label or "").strip(STRIP)
        value = re.sub(r"\s+", " ", value or "").strip(STRIP).replace("''", '"')
        if not value or len(label) > 80 or (label and NOISE.search(label)):
            return
        line = f"{label}: {value}" if label else value
        line = line[:MAX_LINE]
        key = line.lower()
        if key in self.seen or self.size + len(line) > MAX_CHARS:
            return
        self.seen.add(key)
        self.lines.append(line)
        self.size += len(line) + 1

    def text(self) -> str | None:
        return "\n".join(self.lines) or None


# ---------- rating ----------

RATING_RE = re.compile(r"(?:Rated\s+)?(\d(?:\.\d)?)\s+out of\s+5\s+stars?", re.IGNORECASE)
COUNT_RE = re.compile(r"([\d,]+)\s+(?:global\s+)?(?:ratings|reviews|total votes)", re.IGNORECASE)


def _rating(soup: BeautifulSoup, out: _Lines) -> None:
    if el := soup.select_one("#acrPopover"):  # Amazon
        if m := RATING_RE.search(el.get("title") or _text(el)):
            out.add("Rating", f"{m.group(1)} out of 5")
        if (count := soup.select_one("#acrCustomerReviewText")) and (n := re.search(r"[\d,]+", _text(count))):
            out.add("Number of ratings", n.group(0))
        return
    # Generic: a "4.7 out of 5 stars" sentence. Prefer one with a count next to it ("419
    # total votes"): that's the product's own rating, not a single review or another product.
    sentences = [
        re.sub(r"\s+", " ", node.parent.get_text(" ") if node.parent else str(node))
        for node in soup.find_all(string=RATING_RE, limit=20)
    ]
    best = next((s for s in sentences if COUNT_RE.search(s)), sentences[0] if sentences else "")
    if m := RATING_RE.search(best):
        out.add("Rating", f"{m.group(1)} out of 5")
        if c := COUNT_RE.search(best):
            out.add("Number of ratings", c.group(1))


# ---------- JSON-LD ----------


def _quantity(v) -> str | None:
    if isinstance(v, dict):
        value, unit = v.get("value"), v.get("unitText") or v.get("unitCode") or ""
        return f"{value} {unit}".strip() if value is not None else None
    return str(v) if v not in (None, "") else None


def _json_ld(soup: BeautifulSoup, out: _Lines) -> None:
    from server.extract.parse import _is_product, _iter_nodes  # avoid an import cycle

    for script in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(script.string or script.get_text() or "")
        except (json.JSONDecodeError, TypeError):
            continue
        for node in _iter_nodes(data):
            if not _is_product(node):
                continue
            rating = node.get("aggregateRating")
            if isinstance(rating, dict):
                if rating.get("ratingValue") is not None:
                    out.add("Rating", f"{rating['ratingValue']} out of {rating.get('bestRating', 5)}")
                count = rating.get("reviewCount") or rating.get("ratingCount")
                if count is not None:
                    out.add("Number of ratings", str(count))
            for key in ("width", "depth", "height", "weight", "size", "material", "color"):
                value = node.get(key)
                if isinstance(value, list):
                    value = ", ".join(filter(None, (_quantity(x) for x in value)))
                out.add(key.capitalize(), _quantity(value))
            props = node.get("additionalProperty") or []
            for prop in props if isinstance(props, list) else [props]:
                if isinstance(prop, dict):
                    out.add(prop.get("name"), _quantity(prop.get("value")) or prop.get("value"))
            return


# ---------- store-specific ----------


def _amazon(soup: BeautifulSoup, out: _Lines) -> None:
    for row in soup.select("#productOverview_feature_div tr"):
        cells = row.find_all("td")
        if len(cells) == 2:
            out.add(_text(cells[0]), _text(cells[1]))
    for li in soup.select("#detailBullets_feature_div li"):
        parts = _text(li).split(":", 1)
        if len(parts) == 2:
            out.add(parts[0], parts[1])
    for li in soup.select("#feature-bullets li")[:6]:
        out.add(None, _text(li))


# Wayfair keeps specs as {"key"/"name": ..., "value": ..., "__typename": "ListingVariant..."}
# pairs in the page's embedded app state (JSON escaped inside a script string).
WAYFAIR_PAIR = re.compile(
    r'\{"(?:key|name)":"([^"]{1,80})","value":"([^"]{1,200})"[^{}]{0,80}?'
    r'"__typename":"ListingVariant(StructuredDimension|Specification)"'
)


def _wayfair(html: str, out: _Lines) -> None:
    unescaped = html.replace('\\"', '"')
    dims, specs = [], []
    for key, value, kind in WAYFAIR_PAIR.findall(unescaped):
        (dims if kind == "StructuredDimension" else specs).append((key, value))
    for key, value in dims + specs:
        out.add(key, value)


WALMART_SPECS = re.compile(r'"specifications":\[(.*?)\]', re.S)
WALMART_PAIR = re.compile(r'"name":"([^"]{1,80})","value":"([^"]{1,200})"')


def _walmart(html: str, out: _Lines) -> None:
    if m := WALMART_SPECS.search(html):
        for name, value in WALMART_PAIR.findall(m.group(1)):
            out.add(name, value)


# ---------- generic ----------

SPEC_HINT = re.compile(
    r"dimension|width|depth|height|length|size|weight|material|color|colour|finish|fabric|"
    r"capacity|seat|assembled|overall|diameter|thickness|pile",
    re.I,
)


def _generic(soup: BeautifulSoup, out: _Lines) -> None:
    """Two-column tables and definition lists that look like specs."""
    for row in soup.select("tr"):
        cells = row.find_all(["th", "td"], recursive=False)
        if len(cells) == 2:
            label = _text(cells[0])
            if SPEC_HINT.search(label):
                out.add(label, _text(cells[1]))
    for dl in soup.find_all("dl"):
        for dt in dl.find_all("dt"):
            dd = dt.find_next_sibling("dd")
            if dd is not None and SPEC_HINT.search(_text(dt)):
                out.add(_text(dt), _text(dd))


def spec_text(soup: BeautifulSoup, html: str, site: str) -> str | None:
    out = _Lines()
    _rating(soup, out)
    if site == "amazon":
        _amazon(soup, out)
    elif site == "wayfair":
        _wayfair(html, out)
    elif site == "walmart":
        _walmart(html, out)
    _json_ld(soup, out)
    _generic(soup, out)
    return out.text()
