"""extract(): direct fetch first, scraper only when blocked and a key is configured."""

import pytest

import server.extract as ex
from server.config import get_settings
from server.extract.fetch import FetchBlocked, Page

GOOD = (
    '<html><head><meta property="og:title" content="Lamp">'
    '<meta property="og:image" content="https://x.com/l.jpg">'
    '<meta property="product:price:amount" content="10"></head></html>'
)
TITLE_ONLY = "<html><head><title>Rug</title></head></html>"


@pytest.fixture
def calls(monkeypatch):
    calls = {"direct": 0, "scraper": 0}
    monkeypatch.setattr(ex.time, "sleep", lambda s: None)
    yield calls
    get_settings.cache_clear()


def _setup(monkeypatch, calls, direct, scraper, key="k"):
    monkeypatch.setenv("SCRAPER_API_KEY", key)
    get_settings.cache_clear()

    def fake_direct(url):
        calls["direct"] += 1
        if direct is None:
            raise FetchBlocked("403")
        return Page(direct, url)

    def fake_scraper(url, api_key):
        calls["scraper"] += 1
        if scraper is None:
            raise FetchBlocked("scraper 500")
        return Page(scraper, url)

    monkeypatch.setattr(ex, "fetch_page", fake_direct)
    monkeypatch.setattr(ex, "fetch_via_scraper", fake_scraper)


def test_direct_ok_skips_scraper(monkeypatch, calls):
    _setup(monkeypatch, calls, GOOD, GOOD)
    assert ex.extract("https://www.ikea.com/p/1").fetch_status == "ok"
    assert calls == {"direct": 1, "scraper": 0}


def test_partial_does_not_spend_credits(monkeypatch, calls):
    _setup(monkeypatch, calls, TITLE_ONLY, GOOD)
    assert ex.extract("https://www.target.com/p/1").fetch_status == "partial"
    assert calls["scraper"] == 0


def test_blocked_falls_back_to_scraper(monkeypatch, calls):
    _setup(monkeypatch, calls, None, GOOD)
    r = ex.extract("https://www.wayfair.com/pdp/x.html")
    assert r.fetch_status == "ok" and r.title == "Lamp"
    assert calls == {"direct": 1, "scraper": 1}


def test_amazon_retries_direct_before_scraper(monkeypatch, calls):
    _setup(monkeypatch, calls, None, GOOD)
    ex.extract("https://www.amazon.com/x/dp/B09B8V1LZ3?tag=y")
    assert calls == {"direct": 2, "scraper": 1}


def test_no_key_no_scraper(monkeypatch, calls):
    _setup(monkeypatch, calls, None, GOOD, key="")
    assert ex.extract("https://www.homedepot.com/p/1").fetch_status == "blocked"
    assert calls["scraper"] == 0


def test_everything_blocked(monkeypatch, calls):
    _setup(monkeypatch, calls, None, None)
    r = ex.extract("https://www.homedepot.com/p/1")
    assert (r.fetch_status, r.store) == ("blocked", "Home Depot")
