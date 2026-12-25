"""SQLite database connection and schema initialization for PAGE 365."""

import os
import sqlite3

DB_PATH = "page365.db"
STATIC_DIR = "static"
UPLOADS_DIR = "uploads"

DEFAULT_RECAP_CATEGORIES = [
    ("BIG WINS", 1),
    ("LESSONS LEARNED", 2),
    ("NEXT FOCUS", 3),
]

DEFAULT_HABIT_COLORS = ["#FFD600", "#2CE69B", "#3B82F6", "#FF5E3A", "#A855F7"]


def get_connection() -> sqlite3.Connection:
    """Return a SQLite connection with Row factory enabled."""
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    """Ensure required directories and all SQLite tables exist."""
    os.makedirs(STATIC_DIR, exist_ok=True)
    os.makedirs(UPLOADS_DIR, exist_ok=True)

    with get_connection() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS entries (
                date_id TEXT PRIMARY KEY,
                page_number INTEGER,
                month_id TEXT,
                year_id TEXT,
                today_note TEXT,
                future_note TEXT,
                future_target_date TEXT,
                future_target_time TEXT DEFAULT '09:00',
                future_status TEXT NOT NULL DEFAULT 'pending',
                future_completed_at TEXT,
                photos_json TEXT,
                updated_at INTEGER
            )
            """
        )
        entry_cols = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(entries)").fetchall()
        }
        if "future_target_time" not in entry_cols:
            conn.execute(
                "ALTER TABLE entries ADD COLUMN future_target_time TEXT DEFAULT '09:00'"
            )
        if "future_status" not in entry_cols:
            conn.execute(
                "ALTER TABLE entries ADD COLUMN future_status TEXT NOT NULL DEFAULT 'pending'"
            )
        if "future_completed_at" not in entry_cols:
            conn.execute("ALTER TABLE entries ADD COLUMN future_completed_at TEXT")
        if "month_id" not in entry_cols:
            conn.execute("ALTER TABLE entries ADD COLUMN month_id TEXT")
        if "year_id" not in entry_cols:
            conn.execute("ALTER TABLE entries ADD COLUMN year_id TEXT")
        if "updated_at" not in entry_cols:
            conn.execute("ALTER TABLE entries ADD COLUMN updated_at INTEGER")
        conn.execute(
            """
            UPDATE entries
            SET month_id = substr(date_id, 1, 7),
                year_id = substr(date_id, 1, 4)
            WHERE month_id IS NULL OR year_id IS NULL
            """
        )

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS habits (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                is_active INTEGER DEFAULT 1,
                color_hex TEXT NOT NULL DEFAULT '#FFD600'
            )
            """
        )
        habit_cols = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(habits)").fetchall()
        }
        if "color_hex" not in habit_cols:
            conn.execute(
                "ALTER TABLE habits ADD COLUMN color_hex TEXT NOT NULL DEFAULT '#FFD600'"
            )
            rows = conn.execute("SELECT id FROM habits ORDER BY id ASC").fetchall()
            for index, row in enumerate(rows):
                conn.execute(
                    "UPDATE habits SET color_hex = ? WHERE id = ?",
                    (DEFAULT_HABIT_COLORS[index % len(DEFAULT_HABIT_COLORS)], row["id"]),
                )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS habit_logs (
                date_id TEXT NOT NULL,
                habit_id INTEGER NOT NULL,
                score INTEGER NOT NULL,
                PRIMARY KEY (date_id, habit_id)
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS period_summaries (
                period_id TEXT PRIMARY KEY,
                scope TEXT NOT NULL,
                reflection TEXT,
                answers_json TEXT,
                ai_wrap TEXT,
                updated_at INTEGER
            )
            """
        )
        summary_cols = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(period_summaries)").fetchall()
        }
        if "answers_json" not in summary_cols:
            conn.execute("ALTER TABLE period_summaries ADD COLUMN answers_json TEXT")
        if "ai_wrap" not in summary_cols:
            conn.execute("ALTER TABLE period_summaries ADD COLUMN ai_wrap TEXT")

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS recap_categories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                sort_order INTEGER DEFAULT 0,
                is_active INTEGER DEFAULT 1
            )
            """
        )
        cat_count = conn.execute("SELECT COUNT(*) FROM recap_categories").fetchone()[0]
        if cat_count == 0:
            conn.executemany(
                "INSERT INTO recap_categories (title, sort_order, is_active) VALUES (?, ?, 1)",
                DEFAULT_RECAP_CATEGORIES,
            )
        else:
            conn.execute(
                """
                UPDATE recap_categories
                SET title = CASE title
                    WHEN 'What I Learned' THEN 'LESSONS LEARNED'
                    WHEN 'Focus For Next Period' THEN 'NEXT FOCUS'
                    ELSE title
                END
                WHERE title IN ('What I Learned', 'Focus For Next Period')
                """
            )
            conn.execute(
                "UPDATE recap_categories SET title = 'BIG WINS' WHERE title = 'Big Wins'"
            )

        conn.commit()
