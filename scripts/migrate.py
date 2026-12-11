"""Apply pending SQL migrations in migrations/ (in filename order) to DATABASE_URL.

Usage: .venv/bin/python -m scripts.migrate
"""

from pathlib import Path

from server import db

MIGRATIONS_DIR = Path(__file__).resolve().parent.parent / "migrations"


def main() -> None:
    with db.connect() as conn:
        conn.execute(
            "create table if not exists schema_migrations "
            "(name text primary key, applied_at timestamptz not null default now())"
        )
        applied = {r["name"] for r in conn.execute("select name from schema_migrations")}
        conn.commit()
        pending = [p for p in sorted(MIGRATIONS_DIR.glob("*.sql")) if p.name not in applied]
        if not pending:
            print("No pending migrations.")
            return
        for path in pending:
            with conn.transaction():
                conn.execute(path.read_text())
                conn.execute("insert into schema_migrations (name) values (%s)", (path.name,))
            print(f"Applied {path.name}")


if __name__ == "__main__":
    main()
