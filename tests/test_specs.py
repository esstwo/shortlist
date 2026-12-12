"""Spec text pulled from product pages (server/extract/specs.py) and cleanup of
Claude's specs (server/categorize.clean_specs)."""

from server.categorize import clean_specs
from server.extract.parse import parse_product


def lines(html: str, url: str) -> list[str]:
    return (parse_product(html, url).spec_text or "").splitlines()


def test_amazon_overview_bullets_and_rating():
    html = """<html><body>
      <span id="acrPopover" title="4.6 out of 5 stars"></span>
      <span id="acrCustomerReviewText">(1,091)</span>
      <div id="productOverview_feature_div"><table>
        <tr><td>Color</td><td>Narrow-white</td></tr>
        <tr><td>Product Dimensions</td><td>15.75"D x 15.75"W x 64.96"H</td></tr>
        <tr><td>ASIN</td><td>B0XXXX</td></tr>
      </table></div>
      <div id="feature-bullets"><ul><li> Made of pure steel. </li></ul></div>
    </body></html>"""
    out = lines(html, "https://www.amazon.com/dp/B0XXXX")
    assert out[:2] == ["Rating: 4.6 out of 5", "Number of ratings: 1,091"]
    assert 'Product Dimensions: 15.75"D x 15.75"W x 64.96"H' in out
    assert "Made of pure steel." in out
    assert not any(line.startswith("ASIN") for line in out)  # noise is dropped


def test_wayfair_embedded_pairs_and_product_rating():
    inch = "'" * 2  # Wayfair writes inches as two single quotes
    pairs = [
        ("key", "Overall Dimensions", f"32{inch} H X 75{inch} W", "StructuredDimension"),
        ("name", "Upholstery Material", "Chenille", "Specification"),
        ("name", "Warranty Length", "1 Year", "Specification"),
    ]
    # As embedded in the page: JSON inside a JS string, so every quote is escaped.
    state = "".join(
        f'{{"{k}":"{label}","value":"{value}","__typename":"ListingVariant{kind}"}}'
        for k, label, value, kind in pairs
    ).replace('"', '\\"')
    html = f"""<html><body>
      <p>Rated 4.8 out of 5 stars.</p>
      <p>Rated 4.7 out of 5 stars. 419 total votes</p>
      <script>self.__next_f.push([1,"{state}"])</script>
    </body></html>"""
    out = lines(html, "https://www.wayfair.com/furniture/pdp/x.html")
    # The rating with a vote count is the product's own, not another product's.
    assert out[:2] == ["Rating: 4.7 out of 5", "Number of ratings: 419"]
    assert 'Overall Dimensions: 32" H X 75" W' in out
    assert "Upholstery Material: Chenille" in out
    assert not any("Warranty" in line for line in out)


def test_json_ld_rating_and_properties():
    html = """<html><head><script type="application/ld+json">
      {"@type": "Product", "name": "Rug",
       "aggregateRating": {"ratingValue": 4.2, "reviewCount": 88},
       "material": "Jute",
       "additionalProperty": [{"name": "Rug Size", "value": "8 x 10 ft"}]}
    </script></head><body></body></html>"""
    out = lines(html, "https://shop.example.com/rug")
    assert "Rating: 4.2 out of 5" in out
    assert "Number of ratings: 88" in out
    assert "Material: Jute" in out
    assert "Rug Size: 8 x 10 ft" in out


def test_generic_tables_keep_only_spec_like_rows():
    html = """<html><body><table>
      <tr><th>Overall Width</th><td>84 in</td></tr>
      <tr><th>Shipping</th><td>Free</td></tr>
    </table><dl><dt>Seat Depth</dt><dd>22 in</dd><dt>Returns</dt><dd>30 days</dd></dl>
    </body></html>"""
    out = lines(html, "https://shop.example.com/sofa")
    assert out == ["Overall Width: 84 in", "Seat Depth: 22 in"]


def test_spec_text_is_capped():
    rows = "".join(f"<tr><th>Width {i}</th><td>{'x' * 200}</td></tr>" for i in range(100))
    text = parse_product(f"<table>{rows}</table>", "https://shop.example.com/x").spec_text
    assert text and len(text) <= 3600


def test_no_specs_on_a_bare_page():
    assert parse_product("<html><title>Hi</title></html>", "https://x.example/p").spec_text is None


def test_clean_specs_bounds_and_extras():
    out = clean_specs(
        {
            "width_in": 84.04,
            "depth_in": -3,
            "height_in": None,
            "material": "  Chenille ",
            "color": "",
            "rating": 7,
            "review_count": 12,
            "extras": [{"label": "Seat depth", "value": "22 in"}, {"label": "", "value": "x"}]
            + [{"label": f"L{i}", "value": "v"} for i in range(6)],
        }
    )
    assert out["width_in"] == 84.0
    assert out["depth_in"] is None and out["rating"] is None and out["color"] is None
    assert out["material"] == "Chenille"
    assert out["extras"][0] == {"label": "Seat depth", "value": "22 in"}
    assert len(out["extras"]) == 4
    assert clean_specs(None) is None
