"""URL cleanup: pull a link out of pasted text, strip tracking, and build a canonical
form so the same product pasted twice (different tracking params) is a duplicate."""

import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

URL_RE = re.compile(r"https?://[^\s<>\"']+", re.IGNORECASE)

# Query params that never change which product a page shows.
TRACKING_PARAMS = re.compile(
    r"^(utm_.*|ath[a-z]*|gclid|gbraid|wbraid|fbclid|msclkid|igshid|mc_[a-z]+|ref|ref_|tag|linkcode|"
    r"linkid|creative|creativeasin|camp|ascsubtag|psc|th|smid|spla|sp_csd|pd_rd_.*|pf_rd_.*|"
    r"content-id|crid|dib|dib_tag|keywords|qid|sprefix|sr|_encoding|athena.*|clickid|irgwc|"
    r"affiliate.*|aff.*|cid|cm_.*|intcmp|icid|lid|sid|wmlspartner|veh|sourceid|adid|"
    r"cmpid|mtc|ds_.*|epik|share|si|srsltid|ranmid|raneaid|ransiteid|clkid)$",
    re.IGNORECASE,
)

# Per-store params that DO select a variant and must be kept.
KEEP_PARAMS = {
    "wayfair": {"piid"},
}

KNOWN_STORES = {
    "amazon": "Amazon",
    "a.co": "Amazon",
    "amzn": "Amazon",
    "wayfair": "Wayfair",
    "homedepot": "Home Depot",
    "walmart": "Walmart",
    "target": "Target",
    "ikea": "IKEA",
    "costco": "Costco",
    "lowes": "Lowe's",
    "potterybarn": "Pottery Barn",
    "westelm": "West Elm",
    "crateandbarrel": "Crate & Barrel",
    "cb2": "CB2",
    "article": "Article",
    "overstock": "Overstock",
    "bestbuy": "Best Buy",
    "etsy": "Etsy",
    "rh": "RH",
    "anthropologie": "Anthropologie",
    "worldmarket": "World Market",
    "potterybarnkids": "Pottery Barn Kids",
}

AMAZON_ASIN = re.compile(r"/(?:dp|gp/product|gp/aw/d|exec/obidos/asin)/([A-Z0-9]{10})", re.IGNORECASE)


class InvalidUrl(ValueError):
    pass


def clean_input_url(text: str) -> str:
    """Accept a bare URL or a pasted share message containing one."""
    text = text.strip()
    match = URL_RE.search(text)
    if not match:
        if re.match(r"^[\w-]+(\.[\w-]+)+(/|$)", text):  # "amazon.com/dp/..." without scheme
            return clean_input_url("https://" + text)
        raise InvalidUrl("That doesn't look like a link")
    url = match.group(0).rstrip(").,;!")
    parts = urlsplit(url)
    if parts.scheme.lower() not in ("http", "https") or not parts.hostname:
        raise InvalidUrl("That doesn't look like a link")
    return url


def _site_key(host: str) -> str:
    host = host.lower().removeprefix("www.").removeprefix("m.")
    if host == "a.co":
        return "a.co"
    if host.startswith("amzn."):
        return "amzn"
    labels = host.split(".")
    # amazon.co.uk, ikea.com.au: skip the second-level part of country domains
    if len(labels) >= 3 and labels[-2] in ("co", "com", "net", "org") and len(labels[-1]) == 2:
        return labels[-3]
    return labels[-2] if len(labels) >= 2 else host


def store_name(url: str) -> str:
    host = urlsplit(url).hostname or ""
    key = _site_key(host)
    if key in KNOWN_STORES:
        return KNOWN_STORES[key]
    return host.lower().removeprefix("www.")


def canonical_url(url: str) -> str:
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    key = _site_key(host)

    if key == "amazon":
        if m := AMAZON_ASIN.search(parts.path):
            base_host = host if host.startswith("www.") else "www." + host.removeprefix("smile.")
            return f"https://{base_host}/dp/{m.group(1).upper()}"

    keep = KEEP_PARAMS.get(key, set())
    query = sorted(
        (k, v)
        for k, v in parse_qsl(parts.query, keep_blank_values=False)
        if k.lower() in keep or (not keep and not TRACKING_PARAMS.match(k))
    )
    path = parts.path.rstrip("/") or "/"
    return urlunsplit(("https", host, path, urlencode(query), ""))
