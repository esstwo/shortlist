"""Pull title / image / price out of a product page.

Order of trust: JSON-LD Product data → store-specific selectors → OpenGraph/meta tags
→ <title>. Each field is filled from the first source that has it."""

import json
import re
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Any, Literal
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup

from server.extract.specs import spec_text
from server.extract.urls import _site_key, store_name

FetchStatus = Literal["ok", "partial", "blocked"]


@dataclass
class Extracted:
    final_url: str
    store: str
    title: str | None = None
    image_url: str | None = None
    price: Decimal | None = None
    currency: str | None = None
    description: str | None = None
    spec_text: str | None = None  # raw "Label: value" lines; see extract/specs.py
    fetch_status: FetchStatus = "partial"


# ---------- helpers ----------

PRICE_RE = re.compile(r"(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?")


def parse_price(value: Any) -> Decimal | None:
    if value is None:
        return None
    if isinstance(value, int | float | Decimal):
        price = Decimal(str(value))
    else:
        m = PRICE_RE.search(str(value))
        if not m:
            return None
        try:
            price = Decimal(m.group(1).replace(",", "") + "." + (m.group(2) or "00"))
        except InvalidOperation:
            return None
    return price.quantize(Decimal("0.01")) if 0 < price < 10_000_000 else None


def _clean(text: str | None, limit: int = 500) -> str | None:
    if not text:
        return None
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit] or None


TITLE_SUFFIXES = re.compile(
    r"\s*(?:[-|:–]\s*)?(?:Walmart\.com|Target|IKEA(?: US)?|Wayfair|The Home Depot|Amazon\.com)\s*$",
    re.IGNORECASE,
)


def clean_title(title: str | None) -> str | None:
    title = _clean(title, 300)
    if not title:
        return None
    title = re.sub(r"^Amazon\.com\s*:\s*", "", title, flags=re.IGNORECASE)
    title = re.sub(r"\s*:\s*[^:]+$", "", title) if title.lower().endswith(": home & kitchen") else title
    title = TITLE_SUFFIXES.sub("", title)
    title = re.sub(r"\s*&\s*Reviews$", "", title.strip(" -|:"), flags=re.IGNORECASE)  # Wayfair
    return title.strip(" -|:") or None


# ---------- JSON-LD ----------


def _iter_nodes(data: Any):
    if isinstance(data, list):
        for d in data:
            yield from _iter_nodes(d)
    elif isinstance(data, dict):
        yield data
        for key in ("@graph", "mainEntity", "itemListElement"):
            if key in data:
                yield from _iter_nodes(data[key])


def _is_product(node: dict) -> bool:
    t = node.get("@type")
    types = t if isinstance(t, list) else [t]
    return any(str(x).lower() in ("product", "productgroup", "individualproduct") for x in types)


def _first_image(value: Any) -> str | None:
    if isinstance(value, str):
        return value
    if isinstance(value, list) and value:
        return _first_image(value[0])
    if isinstance(value, dict):
        return value.get("url") or value.get("contentUrl")
    return None


def _offer_price(offers: Any) -> tuple[Decimal | None, str | None]:
    for offer in offers if isinstance(offers, list) else [offers]:
        if not isinstance(offer, dict):
            continue
        spec = offer.get("priceSpecification")
        if isinstance(spec, list):
            spec = spec[0] if spec else None
        for raw in (
            offer.get("price"),
            offer.get("lowPrice"),
            spec.get("price") if isinstance(spec, dict) else None,
        ):
            if (price := parse_price(raw)) is not None:
                return price, offer.get("priceCurrency") or (spec or {}).get("priceCurrency")
        if "offers" in offer:  # AggregateOffer nesting
            nested = _offer_price(offer["offers"])
            if nested[0] is not None:
                return nested
    return None, None


def from_json_ld(soup: BeautifulSoup) -> dict:
    for script in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(script.string or script.get_text() or "")
        except (json.JSONDecodeError, TypeError):
            continue
        for node in _iter_nodes(data):
            if not _is_product(node):
                continue
            offers = node.get("offers")
            if offers is None and isinstance(node.get("hasVariant"), list) and node["hasVariant"]:
                offers = node["hasVariant"][0].get("offers")
            price, currency = _offer_price(offers) if offers is not None else (None, None)
            return {
                "title": node.get("name"),
                "image_url": _first_image(node.get("image")),
                "price": price,
                "currency": currency,
                "description": node.get("description"),
            }
    return {}


# ---------- OpenGraph / meta ----------


def _meta(soup: BeautifulSoup, *names: str) -> str | None:
    for name in names:
        tag = soup.find("meta", attrs={"property": name}) or soup.find("meta", attrs={"name": name})
        if tag is None:
            tag = soup.find("meta", attrs={"itemprop": name})
        if tag and tag.get("content"):
            return tag["content"]
    return None


def from_meta(soup: BeautifulSoup) -> dict:
    return {
        "title": _meta(soup, "og:title", "twitter:title"),
        "image_url": _meta(soup, "og:image:secure_url", "og:image", "twitter:image", "image"),
        "price": parse_price(_meta(soup, "product:price:amount", "og:price:amount", "price")),
        "currency": _meta(soup, "product:price:currency", "og:price:currency", "priceCurrency"),
        "description": _meta(soup, "og:description", "description"),
    }


# ---------- store-specific ----------


def from_amazon(soup: BeautifulSoup) -> dict:
    out: dict = {}
    if el := soup.select_one("#productTitle"):
        out["title"] = el.get_text()
    if img := soup.select_one("#landingImage, #imgBlkFront, #main-image"):
        out["image_url"] = img.get("data-old-hires") or None
        if not out["image_url"] and (dyn := img.get("data-a-dynamic-image")):
            try:  # {"url": [w, h], ...}: take the largest
                sizes = json.loads(dyn)
                out["image_url"] = max(sizes, key=lambda u: sizes[u][0] * sizes[u][1])
            except (ValueError, TypeError):
                pass
        out["image_url"] = out["image_url"] or img.get("src")
    for sel in (
        "#corePrice_feature_div .a-price .a-offscreen",
        "#corePriceDisplay_desktop_feature_div .a-price .a-offscreen",
        "#apex_desktop .a-price .a-offscreen",
        "#priceblock_ourprice",
        "#priceblock_dealprice",
        "#price_inside_buybox",
        "#newBuyBoxPrice",
    ):
        if (el := soup.select_one(sel)) and (price := parse_price(el.get_text())):
            out["price"], out["currency"] = price, "USD"
            break
    return out


WAYFAIR_PRICE = re.compile(r'leadPrice\\?"\s*:\s*\{\s*\\?"displayPrice\\?"\s*:\s*\\?"\$*([\d,]+(?:\.\d{2})?)')


def from_wayfair(html: str) -> dict:
    """Wayfair renders price client-side; the first leadPrice in the embedded state is the
    product's current (possibly sale) price."""
    if m := WAYFAIR_PRICE.search(html):
        return {"price": parse_price(m.group(1)), "currency": "USD"}
    return {}


RENDERED_PRICE_SELECTORS = (
    '[data-test="product-price"]',  # Target (rendered page from the browser button)
    '[data-testid="PriceDisplay"]',  # Wayfair
    '[data-automation-id="product-price"] [itemprop="price"]',  # Walmart
    "#standard-price .price-format__main-price",  # Home Depot
)


def from_generic_price(soup: BeautifulSoup) -> dict:
    """Last resort for price: known rendered price elements, then microdata itemprop=price."""
    for sel in RENDERED_PRICE_SELECTORS:
        if (el := soup.select_one(sel)) and (price := parse_price(el.get_text(" "))):
            return {"price": price}
    el = soup.find(attrs={"itemprop": "price"})
    if el is not None:
        raw = el.get("content") or el.get_text()
        if price := parse_price(raw):
            return {"price": price}
    return {}


# ---------- main ----------


def parse_product(html: str, final_url: str) -> Extracted:
    soup = BeautifulSoup(html, "lxml")
    sources = [from_json_ld(soup)]
    site = _site_key(urlsplit(final_url).hostname or "")
    if site == "amazon":
        sources.append(from_amazon(soup))
    elif site == "wayfair":
        sources.append(from_wayfair(html))
    sources.append(from_meta(soup))
    sources.append(from_generic_price(soup))
    if soup.title and soup.title.string:
        sources.append({"title": soup.title.string})

    merged: dict = {}
    for src in sources:
        for key, value in src.items():
            if value and not merged.get(key):
                merged[key] = value

    image = merged.get("image_url")
    if image:
        image = urljoin(final_url, image.strip())
        if image.startswith("http://"):
            image = "https://" + image.removeprefix("http://")

    known = store_name(final_url)
    result = Extracted(
        final_url=final_url,
        # Unknown shops fall back to og:site_name ("Article", "Burrow") before the bare domain.
        store=(_clean(_meta(soup, "og:site_name"), 60) or known) if "." in known else known,
        title=clean_title(merged.get("title")),
        image_url=image,
        price=merged.get("price"),
        currency=(merged.get("currency") or "USD").upper()[:3],
        description=_clean(merged.get("description"), 1000),
        spec_text=spec_text(soup, html, site),
    )
    filled = sum(bool(x) for x in (result.title, result.image_url, result.price))
    result.fetch_status = "ok" if filled == 3 else "partial" if filled else "blocked"
    return result
