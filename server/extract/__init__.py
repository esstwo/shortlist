"""Best-effort product details from a store URL: fetch the page, then parse it."""

import logging
import time

from server.config import get_settings
from server.extract.fetch import FetchBlocked, fetch_page, fetch_via_scraper
from server.extract.parse import Extracted, parse_product
from server.extract.urls import canonical_url, clean_input_url, store_name

__all__ = ["Extracted", "extract", "canonical_url", "clean_input_url", "store_name"]

log = logging.getLogger("shortlist.extract")


def _direct(target: str, store: str) -> Extracted | None:
    # Amazon challenges a share of requests at random, so it gets one more try.
    for attempt in range(2 if store == "Amazon" else 1):
        if attempt:
            time.sleep(1.0)
        try:
            page = fetch_page(target)
            return parse_product(page.html, page.final_url)
        except FetchBlocked as e:
            log.warning("direct fetch blocked: store=%s attempt=%d reason=%s", store, attempt + 1, e)
    return None


def extract(url: str) -> Extracted:
    """Never raises for store-side problems: if every route is blocked the result has
    fetch_status='blocked' and only what we know from the URL."""
    store = store_name(url)
    # Fetch the clean URL (for Amazon that's the short /dp/ASIN form).
    target = canonical_url(url) if store == "Amazon" else url

    result = _direct(target, store)
    # Only a fully blocked fetch is worth scraper credits: a partial page (e.g. Target,
    # which loads prices client-side) would look the same through the scraper.
    if result is not None and result.fetch_status != "blocked":
        return result

    api_key = get_settings().scraper_api_key
    if api_key:
        try:
            page = fetch_via_scraper(target, api_key)
            via_scraper = parse_product(page.html, page.final_url)
            log.info("scraper fallback: store=%s status=%s", store, via_scraper.fetch_status)
            if result is None or _score(via_scraper) > _score(result):
                result = via_scraper
        except FetchBlocked as e:
            log.warning("scraper fallback failed: store=%s reason=%s", store, e)

    return result or Extracted(final_url=url, store=store, fetch_status="blocked")


def _score(r: Extracted) -> int:
    return sum(bool(x) for x in (r.title, r.image_url, r.price))
