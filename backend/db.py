"""SQLite persistence for analyses and ZK verification audit records."""
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent.parent / "data" / "rave.db"


def init_db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS analyses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                product_id TEXT NOT NULL,
                product_title TEXT NOT NULL,
                trust_score INTEGER NOT NULL,
                verdict TEXT NOT NULL,
                result_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS zk_audit (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                commitment TEXT NOT NULL,
                nullifier TEXT NOT NULL UNIQUE,
                tx_hash TEXT,
                block_number INTEGER,
                status TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS reviews (
                analysis_id INTEGER NOT NULL REFERENCES analyses(id),
                review_id TEXT NOT NULL, reviewer_hash TEXT NOT NULL,
                rating INTEGER NOT NULL, text TEXT NOT NULL, trust_score INTEGER NOT NULL,
                PRIMARY KEY (analysis_id, review_id)
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS verified_badges (
                tx_hash TEXT PRIMARY KEY, contract TEXT NOT NULL, wallet TEXT NOT NULL,
                token_id INTEGER NOT NULL, block_number INTEGER NOT NULL,
                commitment TEXT NOT NULL, nullifier TEXT NOT NULL
            )
        """)
        conn.commit()


def save_analysis(result: dict):
    with sqlite3.connect(DB_PATH) as conn:
        row = conn.execute(
            "INSERT INTO analyses (product_id, product_title, trust_score, verdict, result_json, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (result["product"]["id"], result["product"]["title"],
             result["summary"]["trustScore"], result["summary"]["verdict"],
             json.dumps(result), datetime.now(timezone.utc).isoformat()),
        )
        conn.executemany("INSERT INTO reviews VALUES (?, ?, ?, ?, ?, ?)", [
            (row.lastrowid, r["reviewId"], r["reviewerHash"], r["rating"], r["clean_text"], r["trust_score"])
            for r in result["reviews"]
        ])
        return row.lastrowid


def get_analysis(analysis_id):
    with sqlite3.connect(DB_PATH) as conn:
        row = conn.execute("SELECT result_json FROM analyses WHERE id=?", (analysis_id,)).fetchone()
    return dict(json.loads(row[0]), analysisId=analysis_id) if row else None


def save_badge(badge):
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("""INSERT OR REPLACE INTO verified_badges VALUES
                        (:txHash, :contract, :wallet, :tokenId, :blockNumber, :commitment, :nullifier)""", badge)
    save_zk_audit(dict(badge, status="VERIFIED_ON_CHAIN"))


def save_zk_audit(entry: dict):
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            "INSERT OR REPLACE INTO zk_audit (commitment, nullifier, tx_hash, block_number, status, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (entry["commitment"], entry["nullifier"], entry.get("txHash"),
             entry.get("blockNumber"), entry["status"], datetime.now(timezone.utc).isoformat()),
        )
        conn.commit()


def list_zk_audit(limit: int = 30):
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            "SELECT commitment, nullifier, tx_hash, block_number, status, created_at "
            "FROM zk_audit ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()
    return [dict(r) for r in rows]
