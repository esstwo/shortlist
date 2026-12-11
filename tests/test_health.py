from fastapi.testclient import TestClient

from server.config import get_settings
from server.main import app


def test_health_without_database(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "")
    get_settings.cache_clear()
    res = TestClient(app).get("/api/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok", "database": "not_configured"}


def test_health_with_unreachable_database(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@127.0.0.1:1/x?connect_timeout=1")
    get_settings.cache_clear()
    res = TestClient(app).get("/api/health")
    assert res.json()["database"] == "error"
    get_settings.cache_clear()
