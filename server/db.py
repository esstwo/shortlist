"""Postgres access. Serverless instances come and go, so we open a short-lived
connection per request against Neon's pooled endpoint instead of keeping a pool."""

from collections.abc import Iterator
from contextlib import contextmanager

import psycopg
from psycopg.rows import dict_row

from server.config import get_settings


class DatabaseNotConfigured(RuntimeError):
    pass


@contextmanager
def connect() -> Iterator[psycopg.Connection]:
    url = get_settings().database_url
    if not url:
        raise DatabaseNotConfigured("DATABASE_URL is not set")
    # prepare_threshold=None: PgBouncer (Neon pooler) in transaction mode can't use prepared statements.
    with psycopg.connect(url, connect_timeout=10, row_factory=dict_row, prepare_threshold=None) as conn:
        yield conn
