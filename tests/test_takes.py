from server.takes import _key, fingerprint, parse_ids


def test_parse_ids_dedupes_sorts_and_caps():
    assert parse_ids("9,3,x,3, 12,,5,7") == [3, 5, 9, 12]
    assert parse_ids("") == []


def test_key_is_order_independent():
    assert _key([12, 3, 9]) == _key([3, 9, 12]) == "3,9,12"


def test_fingerprint_changes_with_what_claude_sees():
    a = [{"id": 1, "price_usd": 100.0, "hearted_by": [], "notes": []}]
    b = [{"id": 1, "price_usd": 100.0, "hearted_by": ["Yogeeta"], "notes": []}]
    same = [{"notes": [], "hearted_by": [], "price_usd": 100.0, "id": 1}]
    assert fingerprint(a) == fingerprint(same)
    assert fingerprint(a) != fingerprint(b)
