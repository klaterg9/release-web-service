"""Password hashing, account seeding and cookie sessions."""
import hashlib
import hmac
import logging
import os
import secrets

from . import config, db

log = logging.getLogger("gws.auth")

PBKDF2_ROUNDS = 240_000
LOCK_THRESHOLD = 10
LOCK_SECONDS = 300


def hash_password(pw: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), PBKDF2_ROUNDS)
    return f"pbkdf2${PBKDF2_ROUNDS}${salt}${dk.hex()}"


def verify_password(pw: str, stored: str) -> bool:
    try:
        _, rounds, salt, digest = stored.split("$")
        dk = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), int(rounds))
        return hmac.compare_digest(dk.hex(), digest)
    except Exception:
        return False


SSH_PW_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O/1/l/I


def generate_ssh_password() -> str:
    """Readable but strong: e.g. Kx7m-Qp2r-Wz9a (~70 bits)."""
    while True:
        pw = "-".join("".join(secrets.choice(SSH_PW_ALPHABET) for _ in range(4)) for _ in range(3))
        if any(c.isupper() for c in pw) and any(c.islower() for c in pw) and any(c.isdigit() for c in pw):
            return pw


def default_password() -> str:
    """Portal password new / reset student accounts get (must be changed on first login)."""
    return db.get_settings().get("default_password") or config.DEFAULT_USER_PASSWORD


def set_default_password(new: str) -> int:
    """Change the default; accounts still on the old default move to the new one. Returns that count."""
    old = default_password()
    moved = 0
    if new != old:
        for u in db.q("SELECT username, password_hash FROM users WHERE role='user'"):
            if verify_password(old, u["password_hash"]):
                db.ex("UPDATE users SET password_hash=?, must_change=1 WHERE username=?",
                      (hash_password(new), u["username"]))
                moved += 1
    db.set_settings({"default_password": new})
    return moved


def seed_accounts():
    """Create admin and user00..user{N-1} on first run (idempotent)."""
    t = db.now()
    s = db.get_settings()
    if not db.q1("SELECT 1 FROM users WHERE username='admin'"):
        # First run only: GWS_ADMIN_PASSWORD, or a random one written once to the log.
        # Either way the admin must pick a new password on first login.
        pw = os.environ.get("GWS_ADMIN_PASSWORD") or secrets.token_urlsafe(12)
        db.ex("INSERT INTO users(username, role, password_hash, must_change, approved, created_at) "
              "VALUES('admin', 'admin', ?, 1, 1, ?)", (hash_password(pw), t))
        if "GWS_ADMIN_PASSWORD" not in os.environ:
            log.warning("created admin account with initial password: %s (change it on first login)", pw)
    for i, u in enumerate(config.USERNAMES):
        if db.q1("SELECT 1 FROM users WHERE username=?", (u,)):
            continue
        db.ex("INSERT INTO users(username, role, password_hash, ssh_password, approved, ssh_port, "
              "home_quota_mb, rootfs_mb, mem_mb, cpus, image, created_at) VALUES(?, 'user', ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)",
              (u, hash_password(default_password()), generate_ssh_password(),
               s["ssh_port_start"] + i, s["default_home_quota_mb"], s["default_rootfs_mb"],
               s["default_mem_mb"], s["default_cpus"], s["default_image"], t))
        db.ex("INSERT OR IGNORE INTO proxies(username, slug, port, is_default, created_at) "
              "VALUES(?, '', ?, 1, ?)", (u, s["default_proxy_port"], t))


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_session(username: str, ip: str, ua: str) -> str:
    token = secrets.token_urlsafe(32)
    t = db.now()
    db.ex("INSERT INTO sessions(token_hash, username, csrf, created_at, expires_at, last_seen, ip, ua) "
          "VALUES(?,?,?,?,?,?,?,?)",
          (_token_hash(token), username, secrets.token_urlsafe(24), t,
           t + config.SESSION_TTL_HOURS * 3600, t, ip, (ua or "")[:300]))
    db.ex("DELETE FROM sessions WHERE expires_at < ?", (t,))
    return token


def get_session(token: str | None):
    if not token:
        return None
    s = db.q1("SELECT s.*, u.role, u.must_change, u.approved, u.disabled FROM sessions s "
              "JOIN users u ON u.username = s.username "
              "WHERE s.token_hash=? AND s.expires_at > ?", (_token_hash(token), db.now()))
    if s and db.now() - s["last_seen"] > 60:
        db.ex("UPDATE sessions SET last_seen=? WHERE token_hash=?", (db.now(), s["token_hash"]))
    return s


def delete_session(token: str):
    db.ex("DELETE FROM sessions WHERE token_hash=?", (_token_hash(token),))


def delete_user_sessions(username: str, keep_token: str | None = None):
    if keep_token:
        db.ex("DELETE FROM sessions WHERE username=? AND token_hash != ?",
              (username, _token_hash(keep_token)))
    else:
        db.ex("DELETE FROM sessions WHERE username=?", (username,))


def backfill_ssh_passwords() -> list[str]:
    """Give a generated SSH password to accounts created before passwords were split."""
    changed = []
    for u in db.q("SELECT username FROM users WHERE role='user' AND (ssh_password IS NULL OR ssh_password='')"):
        db.ex("UPDATE users SET ssh_password=?, password_plain=NULL WHERE username=?",
              (generate_ssh_password(), u["username"]))
        changed.append(u["username"])
    return changed
