import bcrypt

from server.config import get_settings
from tests.conftest import PASSWORD


def test_me_requires_cookie(client):
    assert client.get("/api/auth/me").status_code == 401


def test_full_login_flow(client):
    res = client.post("/api/auth/login", json={"password": PASSWORD})
    assert res.status_code == 200
    assert res.json() == {"person": None, "people": ["Sumedh", "Yogeeta"]}
    cookie = res.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie

    assert client.get("/api/auth/me").json()["person"] is None

    res = client.post("/api/auth/person", json={"person": "Yogeeta"})
    assert res.status_code == 200
    assert client.get("/api/auth/me").json()["person"] == "Yogeeta"

    assert client.post("/api/auth/logout").status_code == 204
    assert client.get("/api/auth/me").status_code == 401


def test_wrong_password(client, failures):
    res = client.post("/api/auth/login", json={"password": "nope"})
    assert res.status_code == 401
    assert "shortlist_session" not in res.headers.get("set-cookie", "")
    assert sum(failures.values()) == 1


def test_rate_limit_after_five_failures(client):
    for _ in range(5):
        assert client.post("/api/auth/login", json={"password": "nope"}).status_code == 401
    # Even the right password is refused while locked out.
    res = client.post("/api/auth/login", json={"password": PASSWORD})
    assert res.status_code == 429


def test_success_clears_failures(client, failures):
    client.post("/api/auth/login", json={"password": "nope"})
    client.post("/api/auth/login", json={"password": PASSWORD})
    assert failures == {}


def test_person_requires_password_first(client):
    assert client.post("/api/auth/person", json={"person": "Sumedh"}).status_code == 401


def test_unknown_person_rejected(client):
    client.post("/api/auth/login", json={"password": PASSWORD})
    assert client.post("/api/auth/person", json={"person": "Mallory"}).status_code == 400


def test_tampered_cookie_rejected(client):
    client.post("/api/auth/login", json={"password": PASSWORD})
    client.post("/api/auth/person", json={"person": "Sumedh"})
    token = client.cookies.get("shortlist_session")
    payload, ts, sig = token.rsplit(".", 2)
    mid = len(sig) // 2  # middle char: the last base64 char may only carry padding bits
    sig = sig[:mid] + ("A" if sig[mid] != "A" else "B") + sig[mid + 1 :]
    # Replace (not add alongside) the real cookie, or both get sent.
    client.cookies.clear()
    client.cookies.set("shortlist_session", f"{payload}.{ts}.{sig}")
    assert client.get("/api/auth/me").status_code == 401


def test_password_change_invalidates_sessions(client, monkeypatch):
    client.post("/api/auth/login", json={"password": PASSWORD})
    client.post("/api/auth/person", json={"person": "Sumedh"})
    monkeypatch.setenv("APP_PASSWORD_HASH", bcrypt.hashpw(b"new password!", bcrypt.gensalt(4)).decode())
    get_settings.cache_clear()
    assert client.get("/api/auth/me").status_code == 401


def test_login_not_configured(client, monkeypatch):
    monkeypatch.setenv("APP_PASSWORD_HASH", "")
    get_settings.cache_clear()
    assert client.post("/api/auth/login", json={"password": PASSWORD}).status_code == 503


def test_health_stays_public(client):
    assert client.get("/api/health").status_code == 200


def test_items_require_login(client):
    assert client.get("/api/items").status_code == 401
    assert client.post("/api/items", json={"url": "https://x.com"}).status_code == 401


def test_hearts_and_notes_require_login(client):
    for method, path in [
        ("put", "/api/items/1/vote"),
        ("delete", "/api/items/1/vote"),
        ("get", "/api/items/1/comments"),
        ("post", "/api/items/1/comments"),
        ("delete", "/api/items/1/comments/1"),
    ]:
        assert getattr(client, method)(path).status_code == 401, (method, path)


def test_taxonomy_changes_require_login(client):
    for method, path in [
        ("patch", "/api/taxonomy/categories/1"),
        ("post", "/api/taxonomy/categories/1/merge"),
        ("post", "/api/taxonomy/rooms"),
        ("patch", "/api/taxonomy/rooms/1"),
        ("put", "/api/taxonomy/rooms/order"),
        ("delete", "/api/taxonomy/rooms/1"),
    ]:
        assert getattr(client, method)(path).status_code == 401, (method, path)
