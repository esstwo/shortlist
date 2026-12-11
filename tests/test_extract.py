from decimal import Decimal

import pytest

from server.extract.fetch import is_private_host, looks_blocked
from server.extract.parse import clean_title, parse_price, parse_product
from server.extract.urls import InvalidUrl, canonical_url, clean_input_url, store_name

# ---------- URLs ----------


@pytest.mark.parametrize(
    "text, expected",
    [
        ("https://www.ikea.com/us/en/p/x-123/", "https://www.ikea.com/us/en/p/x-123/"),
        ("Look at this one! https://a.co/d/abc123 what do you think?", "https://a.co/d/abc123"),
        ("(https://www.target.com/p/x/-/A-1).", "https://www.target.com/p/x/-/A-1"),
        ("amazon.com/dp/B09B8V1LZ3", "https://amazon.com/dp/B09B8V1LZ3"),
    ],
)
def test_clean_input_url(text, expected):
    assert clean_input_url(text) == expected


@pytest.mark.parametrize("text", ["", "hello there", "ftp://x.com/file", "javascript:alert(1)"])
def test_clean_input_url_rejects(text):
    with pytest.raises(InvalidUrl):
        clean_input_url(text)


@pytest.mark.parametrize(
    "url, expected",
    [
        # Amazon: every product URL shape collapses to /dp/ASIN
        (
            "https://www.amazon.com/Echo-Dot/dp/b09b8v1lz3/ref=sr_1_3?crid=X&keywords=echo&th=1",
            "https://www.amazon.com/dp/B09B8V1LZ3",
        ),
        ("https://amazon.com/gp/product/B09B8V1LZ3?psc=1", "https://www.amazon.com/dp/B09B8V1LZ3"),
        # Tracking params dropped, real params kept and sorted
        (
            "https://www.walmart.com/ip/Sofa/123?utm_source=x&wmlspartner=y&selected=true&athbdg=L1",
            "https://www.walmart.com/ip/Sofa/123?selected=true",
        ),
        # Wayfair keeps only the variant param
        (
            "https://www.wayfair.com/furniture/pdp/sofa-w0093.html?piid=123&auctionId=abc&trackingId=z",
            "https://www.wayfair.com/furniture/pdp/sofa-w0093.html?piid=123",
        ),
        ("http://WWW.IKEA.com/us/en/p/besta-s996/#reviews", "https://www.ikea.com/us/en/p/besta-s996"),
    ],
)
def test_canonical_url(url, expected):
    assert canonical_url(url) == expected


def test_store_name():
    assert store_name("https://www.homedepot.com/p/x/123") == "Home Depot"
    assert store_name("https://a.co/d/xyz") == "Amazon"
    assert store_name("https://www.amazon.co.uk/dp/X") == "Amazon"
    assert store_name("https://shop.burrow.com/sofa") == "shop.burrow.com"


# ---------- price / title ----------


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("$1,299.99", Decimal("1299.99")),
        ("549", Decimal("549.00")),
        (354.99, Decimal("354.99")),
        ("USD 89.5", Decimal("89.50")),
        ("Free", None),
        (None, None),
        ("0", None),
    ],
)
def test_parse_price(raw, expected):
    assert parse_price(raw) == expected


def test_clean_title():
    assert clean_title("Amazon.com: Echo Dot (5th Gen)") == "Echo Dot (5th Gen)"
    assert clean_title("Ucloveria Sofa - Walmart.com") == "Ucloveria Sofa"
    assert clean_title("  BESTÅ storage\n combination - IKEA US ") == "BESTÅ storage combination"


# ---------- page parsing ----------

JSON_LD_PAGE = """
<html><head><title>Fallback title</title>
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[
  {"@type":"BreadcrumbList"},
  {"@type":["Product"],"name":"Oak Coffee Table","image":[{"url":"/img/table.jpg"}],
   "offers":{"@type":"AggregateOffer","lowPrice":"249.00","priceCurrency":"usd"}}]}</script>
<meta property="og:title" content="OG title">
</head><body></body></html>
"""


def test_json_ld_product_wins():
    r = parse_product(JSON_LD_PAGE, "https://www.ikea.com/us/en/p/table/")
    assert r.title == "Oak Coffee Table"
    assert r.image_url == "https://www.ikea.com/img/table.jpg"
    assert r.price == Decimal("249.00")
    assert r.currency == "USD"
    assert r.store == "IKEA"
    assert r.fetch_status == "ok"


def test_open_graph_fallback_and_unknown_store():
    html = """<html><head>
      <meta property="og:title" content="Nomad Sofa">
      <meta property="og:site_name" content="Burrow">
      <meta property="og:image" content="http://cdn.burrow.com/sofa.jpg">
      <meta property="product:price:amount" content="1,595.00">
    </head></html>"""
    r = parse_product(html, "https://burrow.com/nomad")
    assert (r.title, r.store, r.price) == ("Nomad Sofa", "Burrow", Decimal("1595.00"))
    assert r.image_url == "https://cdn.burrow.com/sofa.jpg"  # upgraded to https
    assert r.fetch_status == "ok"


def test_amazon_selectors():
    html = """<html><head><title>Amazon.com: Lamp</title></head><body>
      <span id="productTitle">  Brass Floor Lamp  </span>
      <img id="landingImage" src="small.jpg"
           data-a-dynamic-image='{"https://m.media-amazon.com/a.jpg":[100,100],
                                  "https://m.media-amazon.com/b.jpg":[1000,1000]}'>
      <div id="corePrice_feature_div"><span class="a-price">
        <span class="a-offscreen">$89.99</span></span></div>
    </body></html>"""
    r = parse_product(html, "https://www.amazon.com/dp/B000000000")
    assert r.title == "Brass Floor Lamp"
    assert r.image_url == "https://m.media-amazon.com/b.jpg"
    assert r.price == Decimal("89.99")


def test_wayfair_embedded_price():
    html = (
        '<html><head><meta property="og:title" content="Perdue Sofa">'
        '<meta property="og:image" content="https://assets.wfcdn.com/s.jpg"></head><body><script>'
        'x = "{\\"pricingInfo\\":{\\"leadPrice\\":{\\"displayPrice\\":\\"$$354.99\\"}}}"'
        "</script></body></html>"
    )
    r = parse_product(html, "https://www.wayfair.com/furniture/pdp/perdue-w1.html")
    assert r.price == Decimal("354.99")
    assert r.fetch_status == "ok"


def test_title_only_is_partial():
    r = parse_product("<html><head><title>Rug - Target</title></head></html>", "https://www.target.com/p/x")
    assert r.title == "Rug"
    assert r.fetch_status == "partial"


def test_empty_page_is_blocked():
    assert parse_product("<html></html>", "https://x.com/").fetch_status == "blocked"


# ---------- block detection ----------


def test_looks_blocked():
    assert looks_blocked(403, "<html>big page</html>")
    assert looks_blocked(202, "")
    assert looks_blocked(200, "<html><title>Robot Check</title></html>")
    assert not looks_blocked(200, "<html>" + "x" * 20000 + " access denied in a review </html>")


def test_is_private_host():
    assert is_private_host("http://127.0.0.1:8000/x")
    assert is_private_host("http://169.254.169.254/latest/meta-data")
    assert is_private_host("http://localhost/")
    assert not is_private_host("https://93.184.215.14/")  # public IP literal
