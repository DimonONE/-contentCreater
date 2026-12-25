"""Задания и статусы аккаунтов в SQLite на постоянном томе: переживают перезапуск контейнера."""
import json
import sqlite3
import threading
from datetime import datetime, timezone

SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
  job_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                       -- publish | authorize
  account_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',    -- queued | processing | completed | failed | unknown
  upload_started INTEGER NOT NULL DEFAULT 0, -- 1: код загрузки уже запущен, повторять вслепую нельзя
  payload TEXT NOT NULL DEFAULT '{}',
  external_id TEXT, url TEXT, published_at TEXT, error_code TEXT, error_message TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS accounts (
  account_id TEXT PRIMARY KEY, status TEXT NOT NULL, error TEXT, updated_at TEXT NOT NULL
);
"""


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


class JobStore:
    def __init__(self, path: str):
        self._lock = threading.Lock()
        self._db = sqlite3.connect(path, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._db.execute("PRAGMA journal_mode=WAL")
        self._db.executescript(SCHEMA)

    def _write(self, sql: str, args: tuple) -> int:
        with self._lock, self._db:
            return self._db.execute(sql, args).rowcount

    def _read(self, sql: str, args: tuple = ()) -> list[dict]:
        with self._lock:
            return [dict(r) for r in self._db.execute(sql, args).fetchall()]

    def create(self, job_id: str, kind: str, account_id: str, payload: dict | None = None) -> bool:
        """False — задание с таким jobId уже есть (ключ идемпотентности)."""
        return self._write(
            "INSERT OR IGNORE INTO jobs (job_id, kind, account_id, payload, created_at) VALUES (?,?,?,?,?)",
            (job_id, kind, account_id, json.dumps(payload or {}, ensure_ascii=False), now()),
        ) == 1

    def get(self, job_id: str) -> dict | None:
        rows = self._read("SELECT * FROM jobs WHERE job_id = ?", (job_id,))
        return rows[0] if rows else None

    def update(self, job_id: str, **fields) -> None:
        cols = ", ".join(f"{k} = ?" for k in fields)  # имена полей — только из кода сервиса
        self._write(f"UPDATE jobs SET {cols} WHERE job_id = ?", (*fields.values(), job_id))

    def unfinished(self) -> list[dict]:
        return self._read("SELECT * FROM jobs WHERE status IN ('queued', 'processing') ORDER BY created_at")

    def active_authorize(self, account_id: str) -> dict | None:
        rows = [j for j in self.unfinished() if j["kind"] == "authorize" and j["account_id"] == account_id]
        return rows[0] if rows else None

    def set_account(self, account_id: str, status: str, error: str | None = None) -> None:
        self._write(
            "INSERT INTO accounts VALUES (?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET "
            "status = excluded.status, error = excluded.error, updated_at = excluded.updated_at",
            (account_id, status, error, now()),
        )

    def get_account(self, account_id: str) -> dict:
        rows = self._read("SELECT * FROM accounts WHERE account_id = ?", (account_id,))
        return rows[0] if rows else {"account_id": account_id, "status": "not_authorized", "error": None, "updated_at": None}

    def accounts(self) -> list[dict]:
        return self._read("SELECT * FROM accounts")

    def close(self) -> None:
        with self._lock:
            self._db.close()
