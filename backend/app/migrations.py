"""Database changes, applied once at startup, in order, with a backup first.

create_all() makes new tables but never changes an existing one, so an older
database (like one made by the September version of the app) was missing
columns the code reads, and the Library failed on it. Two things run at every
start:

1. Missing columns are added for every model, from the models themselves.
   Adding a column to a model in database.py needs nothing more.
2. Numbered steps below, for changes a column add can't do (moving data,
   renaming). Each runs once; schema_migrations records which have run.

To add a step: append (next number, "what it does", function(conn)) to STEPS.
"""

from datetime import datetime, timezone

from sqlalchemy import text


def _usage_month_with_year(conn):
    """usage_reset_month was 1-12; it is now year*100+month (202612)."""
    now = datetime.now(timezone.utc)
    conn.execute(text(
        "UPDATE users SET usage_reset_month = "
        "CASE WHEN usage_reset_month <= :m THEN :y * 100 + usage_reset_month "
        "ELSE (:y - 1) * 100 + usage_reset_month END "
        "WHERE usage_reset_month BETWEEN 1 AND 12"
    ), {"m": now.month, "y": now.year})


STEPS = [
    (1, "store the year with the monthly usage reset", _usage_month_with_year),
]


def _columns(conn, table):
    return {r[1] for r in conn.execute(text(f'PRAGMA table_info("{table}")'))}


def _default_sql(col):
    d = col.default
    if d is None or not getattr(d, "is_scalar", False):
        return ""
    v = d.arg
    if isinstance(v, bool):
        return f" DEFAULT {int(v)}"
    if isinstance(v, (int, float)):
        return f" DEFAULT {v}"
    if isinstance(v, str):
        return " DEFAULT '" + v.replace("'", "''") + "'"
    return ""


def missing_columns(engine, metadata):
    out = []
    with engine.connect() as conn:
        for table in metadata.sorted_tables:
            have = _columns(conn, table.name)
            if not have:
                continue  # create_all makes it whole
            out += [(table.name, c) for c in table.columns if c.name not in have]
    return out


def _backup(reason):
    try:
        import maintenance
        p = maintenance.backup_now()
        print(f"[migrations] backed up to {p.name} before {reason}")
    except Exception as e:
        print(f"[migrations] backup before {reason} failed: {e}")
        raise


def run(engine, metadata, fresh: bool = False) -> list:
    """Bring the database up to date. Returns what was done. A fresh database
    (just made by create_all) only records the steps as done."""
    done = []
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT)"))
        applied = {r[0] for r in conn.execute(text("SELECT version FROM schema_migrations"))}
        has_users = bool(_columns(conn, "users"))
    pending = [s for s in STEPS if s[0] not in applied]
    missing = missing_columns(engine, metadata)
    if not fresh and (missing or pending):
        _backup("changing the database")
    for table, col in missing:
        ddl = f'ALTER TABLE "{table}" ADD COLUMN "{col.name}" {col.type.compile(engine.dialect)}{_default_sql(col)}'
        with engine.begin() as conn:
            conn.execute(text(ddl))
        done.append(f"added {table}.{col.name}")
    for version, name, fn in pending:
        with engine.begin() as conn:
            if has_users and not fresh:
                fn(conn)
            conn.execute(text("INSERT INTO schema_migrations (version, name, applied_at) VALUES (:v, :n, :t)"),
                         {"v": version, "n": name, "t": datetime.now(timezone.utc).isoformat()})
        done.append(f"step {version}: {name}")
    for d in done:
        print(f"[migrations] {d}")
    return done
