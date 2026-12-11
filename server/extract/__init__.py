"""Best-effort product details from a store URL: fetch the page, then parse it."""

import time

from server.extract.fetch import FetchBlocked, fetch_page
from server.extract.parse import Extracted, parse_product
from server.extract.urls import canonical_url, clean_input_url, store_name

__all__ = ["Extracted", "extract", "canonical_url", "clean_input_url", "store_name"]


def extract(url: str) -> Extracted:
    """Never raises for store-side problems: a blocked or failed fetch comes back as
    fetch_status='blocked' with whatever we know from the URL alone."""
    # Fetch the clean URL (for Amazon that's the short /dp/ASIN form). Amazon challenges
    # a share of requests at random, so a challenged fetch gets one more try.
    target = canonical_url(url) if "amazon." in url else url
    for attempt in range(2):
        try:
            page = fetch_page(target)
            return parse_product(page.html, page.final_url)
        except FetchBlocked:
            if attempt == 0 and store_name(url) == "Amazon":
                time.sleep(1.0)
                continue
            break
    return Extracted(final_url=url, store=store_name(url), fetch_status="blocked")
