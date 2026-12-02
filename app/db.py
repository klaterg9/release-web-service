"""SQLite storage: accounts, sessions, proxies, settings, events and metrics."""
import json
import sqlite3
import threading
import time

from . import config

_local = threading.local()

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    username       TEXT PRIMARY KEY,
    role           TEXT NOT NULL,
    password_hash  TEXT NOT NULL,
    password_plain TEXT,
    must_change    INTEGER NOT NULL DEFAULT 0,
    approved       INTEGER NOT NULL DEFAULT 0,
    requested_at   INTEGER,
    approved_at    INTEGER,
    ssh_port       INTEGER,
    home_quota_mb  INTEGER,
    rootfs_mb      INTEGER,
    mem_mb         INTEGER,
    cpus           REAL,
    note           TEXT DEFAULT '',
    created_at     INTEGER NOT NULL,
    last_login_at  INTEGER,
    last_ssh_at    INTEGER,
    failed_count   INTEGER NOT NULL DEFAULT 0,
    locked_until   INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    username   TEXT NOT NULL,
    csrf       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    last_seen  INTEGER NOT NULL,
    ip         TEXT,
    ua         TEXT
);
CREATE TABLE IF NOT EXISTS proxies (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    username   TEXT NOT NULL,
    slug       TEXT NOT NULL,
    port       INTEGER NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE(username, slug)
);
-- Likes on the public release list. voter = random id from a browser cookie (no login there).
-- Cleared with the proxy on delete and for the whole account on instance reset (proxy.py).
CREATE TABLE IF NOT EXISTS proxy_likes (
    proxy_id   INTEGER NOT NULL,
    voter      TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (proxy_id, voter)
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    ts       INTEGER NOT NULL,
    type     TEXT NOT NULL,
    username TEXT,
    actor    TEXT,
    ip       TEXT,
    detail   TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
CREATE INDEX IF NOT EXISTS idx_events_user ON events(username, ts);
CREATE INDEX IF NOT EXISTS idx_events_type ON events(type, ts);
CREATE TABLE IF NOT EXISTS metrics_host (
    ts INTEGER PRIMARY KEY, cpu REAL, mem_used INTEGER, mem_total INTEGER,
    disk_used INTEGER, disk_total INTEGER, data_used INTEGER, data_total INTEGER,
    rx_bps REAL, tx_bps REAL, load1 REAL, running INTEGER, ssh_total INTEGER
);
CREATE TABLE IF NOT EXISTS metrics_container (
    ts INTEGER NOT NULL, username TEXT NOT NULL, cpu REAL, mem INTEGER,
    mem_limit INTEGER, rx_bps REAL, tx_bps REAL, home_used INTEGER, ssh INTEGER,
    PRIMARY KEY (username, ts)
);
CREATE INDEX IF NOT EXISTS idx_mc_ts ON metrics_container(ts);
CREATE TABLE IF NOT EXISTS metrics_host_hourly (
    hour INTEGER PRIMARY KEY, cpu_avg REAL, cpu_max REAL, mem_avg REAL, mem_max REAL,
    disk_used INTEGER, data_used INTEGER, rx_bytes REAL, tx_bytes REAL, running_max INTEGER
);
CREATE TABLE IF NOT EXISTS metrics_container_hourly (
    hour INTEGER NOT NULL, username TEXT NOT NULL, cpu_avg REAL, cpu_max REAL,
    mem_avg REAL, mem_max REAL, rx_bytes REAL, tx_bytes REAL, home_used INTEGER,
    PRIMARY KEY (hour, username)
);
CREATE TABLE IF NOT EXISTS releases (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    label       TEXT NOT NULL UNIQUE,
    released_at INTEGER NOT NULL,
    notes       TEXT DEFAULT '',
    source      TEXT NOT NULL DEFAULT 'manual',
    created_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS periods (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    label      TEXT NOT NULL,
    start_ts   INTEGER NOT NULL,
    end_ts     INTEGER NOT NULL,
    notes      TEXT DEFAULT '',
    created_at INTEGER NOT NULL
);
-- Workspace images admins can assign; the built-in ones are seeded from config.BUILTIN_IMAGES.
CREATE TABLE IF NOT EXISTS images (
    key        TEXT PRIMARY KEY,          -- users.image refers to this
    label      TEXT NOT NULL,
    ref        TEXT NOT NULL,             -- docker image reference the containers are created from
    tool       TEXT NOT NULL DEFAULT 'claude',   -- AI tool the student guides describe: codex | claude
    source     TEXT NOT NULL DEFAULT 'builtin',  -- builtin | tag | pull | upload
    builtin    INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    checked_at INTEGER,
    check_ok   INTEGER,
    check_msg  TEXT
);
CREATE TABLE IF NOT EXISTS proxy_hourly (
    hour INTEGER NOT NULL, username TEXT NOT NULL, slug TEXT NOT NULL,
    requests INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0,
    s2xx INTEGER NOT NULL DEFAULT 0, s3xx INTEGER NOT NULL DEFAULT 0,
    s4xx INTEGER NOT NULL DEFAULT 0, s5xx INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (hour, username, slug)
);
"""


def conn() -> sqlite3.Connection:
    c = getattr(_local, "conn", None)
    if c is None:
        c = sqlite3.connect(config.DB_PATH, timeout=30, isolation_level=None)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA journal_mode=WAL")
        c.execute("PRAGMA synchronous=NORMAL")
        c.execute("PRAGMA foreign_keys=ON")
        _local.conn = c
    return c


def q(sql, args=()):
    return [dict(r) for r in conn().execute(sql, args).fetchall()]


def q1(sql, args=()):
    r = conn().execute(sql, args).fetchone()
    return dict(r) if r else None


def ex(sql, args=()):
    return conn().execute(sql, args)


def exmany(sql, rows):
    c = conn()
    c.execute("BEGIN")
    try:
        c.executemany(sql, rows)
        c.execute("COMMIT")
    except Exception:
        c.execute("ROLLBACK")
        raise


def now() -> int:
    return int(time.time())


MIGRATIONS = [
    "ALTER TABLE metrics_host_hourly ADD COLUMN ssh_max INTEGER",
    "ALTER TABLE metrics_container_hourly ADD COLUMN ssh_max INTEGER",
    "ALTER TABLE metrics_container_hourly ADD COLUMN ssh_sec INTEGER",
    "ALTER TABLE metrics_container_hourly ADD COLUMN up_sec INTEGER",
    # ssh_port = host port the container binds; ssh_public_port = gateway port students connect to.
    "ALTER TABLE users ADD COLUMN ssh_public_port INTEGER",
    # SSH password is generated and separate from the portal login password.
    "ALTER TABLE users ADD COLUMN ssh_password TEXT",
    # 1 = proxy removes /userNN prefix (simple servers), 0 = keep it (dev servers with a base path)
    "ALTER TABLE proxies ADD COLUMN strip_prefix INTEGER NOT NULL DEFAULT 1",
    # key of the images table the workspace is created from
    "ALTER TABLE users ADD COLUMN image TEXT NOT NULL DEFAULT 'codex'",
    # one-line "what is this site" shown in the student, peer, public and admin lists
    "ALTER TABLE proxies ADD COLUMN description TEXT NOT NULL DEFAULT ''",
    # requests already answered by an approval used to linger and show as pending after a revoke
    "UPDATE users SET requested_at=NULL WHERE requested_at <= approved_at",
    # 1 = account switched off by an admin: no login, container stopped, left out of the memory budget
    "ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0",
]


def init():
    config.APP_DATA.mkdir(parents=True, exist_ok=True)
    conn().executescript(SCHEMA)
    for sql in MIGRATIONS:
        try:
            ex(sql)
        except sqlite3.OperationalError:
            pass  # already applied


# ---- settings -------------------------------------------------------------

def get_settings() -> dict:
    out = dict(config.DEFAULT_SETTINGS)
    for r in q("SELECT key, value FROM settings"):
        out[r["key"]] = json.loads(r["value"])
    return out


def set_settings(values: dict):
    for k, v in values.items():
        ex("INSERT INTO settings(key, value) VALUES(?, ?) "
           "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (k, json.dumps(v)))


def kv_get(key, default=None):
    r = q1("SELECT value FROM kv WHERE key=?", (key,))
    return json.loads(r["value"]) if r else default


def kv_set(key, value):
    ex("INSERT INTO kv(key, value) VALUES(?, ?) "
       "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, json.dumps(value)))


# ---- events ---------------------------------------------------------------

def log_event(type_, username=None, actor=None, ip=None, ts=None, **detail):
    ex("INSERT INTO events(ts, type, username, actor, ip, detail) VALUES(?,?,?,?,?,?)",
       (ts or now(), type_, username, actor, ip,
        json.dumps(detail, ensure_ascii=False) if detail else None))
