"""Routes for Books & Calendar archive queries and Weekly/Monthly Recaps."""

from datetime import date, timedelta
import json
import time
from typing import Dict, Literal, Optional, Tuple

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from database import DEFAULT_RECAP_CATEGORIES, get_connection

router = APIRouter(prefix="/api", tags=["archive"])


class SummarySaveRequest(BaseModel):
    period_id: str
    scope: Literal["week", "month", "year"]
    reflection: Optional[str] = None
    answers: Optional[Dict[str, str]] = None


class RecapSaveRequest(BaseModel):
    period_id: str
    scope: Literal["week", "month"]
    answers: Dict[str, str] = Field(default_factory=dict)
    ai_wrap: Optional[str] = None


class RecapCategoryRequest(BaseModel):
    action: Literal["add", "delete"]
    id: Optional[int] = None
    title: Optional[str] = None


def resolve_date_bounds(scope: str, value: str) -> Tuple[str, str, int]:
    """Return inclusive (start_date_id, end_date_id, total_days) for week, month, or year."""
    if scope == "week":
        try:
            year_str, week_str = value.split("-W")
            year, week = int(year_str), int(week_str)
            start = date.fromisocalendar(year, week, 1)
            end = date.fromisocalendar(year, week, 7)
            return start.isoformat(), end.isoformat(), 7
        except (ValueError, IndexError) as exc:
            raise HTTPException(status_code=400, detail="Week value must be YYYY-Www.") from exc

    if scope == "month":
        try:
            year_str, month_str = value.split("-")
            year_i, month_i = int(year_str), int(month_str)
            start = date(year_i, month_i, 1)
            if month_i == 12:
                end = date(year_i, 12, 31)
            else:
                end = date(year_i, month_i + 1, 1) - timedelta(days=1)
            total_days = (end - start).days + 1
            return start.isoformat(), end.isoformat(), total_days
        except (ValueError, IndexError) as exc:
            raise HTTPException(status_code=400, detail="Month value must be YYYY-MM.") from exc

    if scope == "year":
        if len(value) != 4 or not value.isdigit():
            raise HTTPException(status_code=400, detail="Year value must be YYYY.")
        y = int(value)
        is_leap = y % 4 == 0 and (y % 100 != 0 or y % 400 == 0)
        return f"{value}-01-01", f"{value}-12-31", 366 if is_leap else 365

    raise HTTPException(status_code=400, detail="Unsupported scope.")


@router.get("/entries/archive")
def get_archive_entries(
    scope: Literal["week", "month", "year"] = Query(...),
    value: str = Query(...),
):
    """Return entries and habit scores for a week, month, or year."""
    period_value = value.strip()
    start_date, end_date, _ = resolve_date_bounds(scope, period_value)

    with get_connection() as conn:
        entry_rows = conn.execute(
            """
            SELECT date_id, page_number, month_id, year_id, today_note, future_note,
                   future_target_date, future_target_time, photos_json, updated_at
            FROM entries
            WHERE date_id BETWEEN ? AND ?
            ORDER BY page_number ASC
            """,
            (start_date, end_date),
        ).fetchall()

        score_rows = conn.execute(
            """
            SELECT hl.date_id, hl.habit_id, hl.score, h.name AS habit_name
            FROM habit_logs hl
            JOIN habits h ON h.id = hl.habit_id
            WHERE hl.date_id BETWEEN ? AND ?
            ORDER BY hl.habit_id ASC
            """,
            (start_date, end_date),
        ).fetchall()

    scores_by_date = {}
    for row in score_rows:
        scores_by_date.setdefault(row["date_id"], []).append(
            {
                "habit_id": row["habit_id"],
                "habit_name": row["habit_name"],
                "score": row["score"],
            }
        )

    entries = []
    for row in entry_rows:
        try:
            photos = json.loads(row["photos_json"] or "[]")
        except json.JSONDecodeError:
            photos = []
        entries.append(
            {
                "date_id": row["date_id"],
                "page_number": row["page_number"],
                "month_id": row["month_id"],
                "year_id": row["year_id"],
                "today_note": row["today_note"] or "",
                "future_note": row["future_note"] or "",
                "future_target_date": row["future_target_date"],
                "future_target_time": row["future_target_time"] or "09:00",
                "photos": photos,
                "updated_at": row["updated_at"],
                "habit_scores": scores_by_date.get(row["date_id"], []),
            }
        )

    return {
        "scope": scope,
        "value": period_value,
        "start_date": start_date,
        "end_date": end_date,
        "entries": entries,
    }


@router.get("/recaps")
def get_recap_data(
    scope: Literal["week", "month"] = Query(...),
    value: str = Query(...),
):
    """Return period stats, habit averages, custom categories, and saved answers."""
    period_value = value.strip()
    start_date, end_date, total_days = resolve_date_bounds(scope, period_value)

    with get_connection() as conn:
        days_logged = conn.execute(
            "SELECT COUNT(*) FROM entries WHERE date_id BETWEEN ? AND ?",
            (start_date, end_date),
        ).fetchone()[0]

        avg_rows = conn.execute(
            """
            SELECT h.id AS habit_id, h.name AS name, ROUND(AVG(hl.score), 2) AS avg_score
            FROM habits h
            LEFT JOIN habit_logs hl
              ON hl.habit_id = h.id AND hl.date_id BETWEEN ? AND ?
            WHERE h.is_active = 1
            GROUP BY h.id
            ORDER BY h.id ASC
            """,
            (start_date, end_date),
        ).fetchall()

        habit_averages = [
            {
                "habit_id": row["habit_id"],
                "name": row["name"],
                "avg_score": row["avg_score"],
            }
            for row in avg_rows
        ]
        scored = [h for h in habit_averages if h["avg_score"] is not None]
        top_habit = max(scored, key=lambda h: h["avg_score"]) if scored else None

        cat_rows = conn.execute(
            "SELECT id, title, sort_order FROM recap_categories WHERE is_active = 1 ORDER BY sort_order ASC, id ASC"
        ).fetchall()
        categories = [dict(row) for row in cat_rows]

        summary_row = conn.execute(
            "SELECT answers_json, ai_wrap, reflection FROM period_summaries WHERE period_id = ?",
            (period_value,),
        ).fetchone()

    answers = {}
    ai_wrap = None
    if summary_row:
        try:
            answers = json.loads(summary_row["answers_json"] or "{}")
        except json.JSONDecodeError:
            answers = {}
        ai_wrap = summary_row["ai_wrap"]

    return {
        "scope": scope,
        "value": period_value,
        "start_date": start_date,
        "end_date": end_date,
        "stats": {
            "days_logged": days_logged,
            "total_days": total_days,
            "top_habit": top_habit,
            "habit_averages": habit_averages,
        },
        "categories": categories,
        "answers": answers,
        "ai_wrap": ai_wrap,
    }


@router.post("/recaps/save")
def save_recap(payload: RecapSaveRequest):
    """Save custom category answers (and optional AI wrap) for a week or month."""
    updated_at = int(time.time())
    answers_json = json.dumps(payload.answers)
    with get_connection() as conn:
        existing = conn.execute(
            "SELECT ai_wrap FROM period_summaries WHERE period_id = ?",
            (payload.period_id.strip(),),
        ).fetchone()
        ai_wrap_val = (
            payload.ai_wrap
            if payload.ai_wrap is not None
            else (existing["ai_wrap"] if existing else None)
        )
        conn.execute(
            """
            INSERT INTO period_summaries (period_id, scope, answers_json, ai_wrap, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(period_id) DO UPDATE SET
                scope = excluded.scope,
                answers_json = excluded.answers_json,
                ai_wrap = excluded.ai_wrap,
                updated_at = excluded.updated_at
            """,
            (payload.period_id.strip(), payload.scope, answers_json, ai_wrap_val, updated_at),
        )
        conn.commit()
    return {"status": "ok", "period_id": payload.period_id.strip()}


@router.post("/recaps/categories")
def manage_recap_categories(payload: RecapCategoryRequest):
    """Add or remove a custom recap category."""
    with get_connection() as conn:
        if payload.action == "add":
            title = (payload.title or "").strip()
            if not title:
                raise HTTPException(status_code=400, detail="Category title is required.")
            max_order = conn.execute(
                "SELECT COALESCE(MAX(sort_order), 0) FROM recap_categories"
            ).fetchone()[0]
            cur = conn.execute(
                "INSERT INTO recap_categories (title, sort_order, is_active) VALUES (?, ?, 1)",
                (title, max_order + 1),
            )
            conn.commit()
            return {"status": "ok", "category": {"id": cur.lastrowid, "title": title}}

        if payload.action == "delete":
            if payload.id is None:
                raise HTTPException(status_code=400, detail="Category id is required.")
            conn.execute(
                "UPDATE recap_categories SET is_active = 0 WHERE id = ?",
                (payload.id,),
            )
            conn.commit()
            return {"status": "ok"}

    raise HTTPException(status_code=400, detail="Unsupported action.")


@router.get("/summary/{period_id}")
def get_summary(
    period_id: str,
    scope: Optional[Literal["week", "month", "year"]] = Query(default=None),
):
    """Load period answers, active categories, and calculated stats."""
    with get_connection() as conn:
        summary_row = conn.execute(
            """
            SELECT period_id, scope, reflection, answers_json, ai_wrap, updated_at
            FROM period_summaries WHERE period_id = ?
            """,
            (period_id,),
        ).fetchone()
        actual_scope = scope or (
            summary_row["scope"]
            if summary_row
            else ("week" if "-W" in period_id else "month" if len(period_id) == 7 else "year")
        )
        start_date, end_date, total_days = resolve_date_bounds(actual_scope, period_id)

        categories = conn.execute(
            """
            SELECT id, title, sort_order FROM recap_categories
            WHERE is_active = 1 ORDER BY sort_order ASC, id ASC
            """
        ).fetchall()
        if not categories:
            conn.executemany(
                "INSERT INTO recap_categories (title, sort_order, is_active) VALUES (?, ?, 1)",
                DEFAULT_RECAP_CATEGORIES,
            )
            conn.commit()
            categories = conn.execute(
                """
                SELECT id, title, sort_order FROM recap_categories
                WHERE is_active = 1 ORDER BY sort_order ASC, id ASC
                """
            ).fetchall()

        days_logged = conn.execute(
            "SELECT COUNT(*) FROM entries WHERE date_id BETWEEN ? AND ?",
            (start_date, end_date),
        ).fetchone()[0]
        avg_rows = conn.execute(
            """
            SELECT h.id AS habit_id, h.name, ROUND(AVG(hl.score), 2) AS avg_score
            FROM habits h
            LEFT JOIN habit_logs hl
              ON hl.habit_id = h.id AND hl.date_id BETWEEN ? AND ?
            WHERE h.is_active = 1
            GROUP BY h.id
            ORDER BY h.id ASC
            """,
            (start_date, end_date),
        ).fetchall()

    habit_averages = [
        {
            "habit_id": row["habit_id"],
            "name": row["name"],
            "avg_score": row["avg_score"],
        }
        for row in avg_rows
    ]
    scored = [habit for habit in habit_averages if habit["avg_score"] is not None]
    top_habit = max(scored, key=lambda habit: habit["avg_score"]) if scored else None
    try:
        answers = json.loads(summary_row["answers_json"] or "{}") if summary_row else {}
    except json.JSONDecodeError:
        answers = {}

    return {
        "period_id": period_id,
        "scope": actual_scope,
        "start_date": start_date,
        "end_date": end_date,
        "categories": [dict(row) for row in categories],
        "answers": answers,
        "reflection": summary_row["reflection"] if summary_row else "",
        "ai_wrap": summary_row["ai_wrap"] if summary_row else None,
        "updated_at": summary_row["updated_at"] if summary_row else None,
        "stats": {
            "days_logged": days_logged,
            "total_days": total_days,
            "top_habit": top_habit,
            "habit_averages": habit_averages,
        },
    }


@router.get("/summaries/all")
def get_saved_summaries(
    recap_type: Literal["week", "month"] = Query(..., alias="type"),
):
    """List all saved recaps of the requested period type, newest first."""
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT period_id, scope, reflection, answers_json, ai_wrap, updated_at
            FROM period_summaries
            WHERE scope = ?
            ORDER BY updated_at DESC, period_id DESC
            """,
            (recap_type,),
        ).fetchall()

    summaries = []
    for row in rows:
        try:
            answers = json.loads(row["answers_json"] or "{}")
        except json.JSONDecodeError:
            answers = {}
        summaries.append(
            {
                "period_id": row["period_id"],
                "scope": row["scope"],
                "reflection": row["reflection"] or "",
                "answers": answers,
                "ai_wrap": row["ai_wrap"],
                "updated_at": row["updated_at"],
            }
        )
    return {"summaries": summaries}


@router.post("/summary")
def save_summary(payload: SummarySaveRequest):
    """Save period category answers and optional legacy reflection text."""
    updated_at = int(time.time())
    with get_connection() as conn:
        existing = conn.execute(
            "SELECT reflection, answers_json FROM period_summaries WHERE period_id = ?",
            (payload.period_id.strip(),),
        ).fetchone()
        reflection = (
            payload.reflection
            if payload.reflection is not None
            else (existing["reflection"] if existing else None)
        )
        answers = (
            payload.answers
            if payload.answers is not None
            else (
                json.loads(existing["answers_json"] or "{}")
                if existing and existing["answers_json"]
                else {}
            )
        )
        conn.execute(
            """
            INSERT INTO period_summaries
                (period_id, scope, reflection, answers_json, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(period_id) DO UPDATE SET
                scope = excluded.scope,
                reflection = excluded.reflection,
                answers_json = excluded.answers_json,
                updated_at = excluded.updated_at
            """,
            (
                payload.period_id.strip(),
                payload.scope,
                reflection,
                json.dumps(answers),
                updated_at,
            ),
        )
        conn.commit()
    return {"status": "ok", "period_id": payload.period_id.strip(), "updated_at": updated_at}
