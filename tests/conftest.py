from contextlib import nullcontext

import bcrypt
import pytest
from fastapi.testclient import TestClient

from server import auth
from server.config import get_settings
from server.main import app

PASSWORD = "correct horse battery"


@pytest.fixture
def failures(monkeypatch):
    """Replace the Postgres-backed rate limiter with an in-memory one."""
    store: dict[str, int] = {}

    class FakeConn:
        def commit(self):
            pass

    monkeypatch.setattr(auth.db, "connect", lambda: nullcontext(FakeConn()))
    monkeypatch.setattr(auth, "recent_failures", lambda conn, ip: store.get(ip, 0))
    monkeypatch.setattr(auth, "record_failure", lambda conn, ip: store.__setitem__(ip, store.get(ip, 0) + 1))
    monkeypatch.setattr(auth, "clear_failures", lambda conn, ip: store.pop(ip, None))
    return store


@pytest.fixture
def client(monkeypatch, failures):
    monkeypatch.setenv("APP_PASSWORD_HASH", bcrypt.hashpw(PASSWORD.encode(), bcrypt.gensalt(4)).decode())
    monkeypatch.setenv("SESSION_SECRET", "test-secret")
    monkeypatch.setenv("PEOPLE", "Sumedh,Yogeeta")
    monkeypatch.setenv("COOKIE_SECURE", "false")
    get_settings.cache_clear()
    yield TestClient(app)
    get_settings.cache_clear()
