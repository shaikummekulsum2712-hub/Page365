"""Routes for daily entries, photo uploads, onboarding init, and page jump."""

from datetime import date, datetime, time as datetime_time
import json
import os
import shutil
import time
from typing import Dict, List, Optional

from fastapi import APIRouter, File, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field

from database import UPLOADS_DIR, get_connection

router = APIRouter(prefix="/api", tags=["entries"])


class EntrySaveRequest(BaseModel):
    date_id: Optional[str] = None
    client_date: Optional[str] = None
    today_note: str = ""
    future_note: str = ""
    future_target_date: Optional[str] = None
    future_target_time: Optional[str] = "09:00"
    photos: List[str] = Field(default_factory=list)
    habit_scores: Dict[str, int] = Field(default_factory=dict)


class AccomplishmentCompleteRequest(BaseModel):
    date_id: str
    client_date: Optional[str] = None


def _deserialize_entry(row) -> dict:
    try:
        photos = json.loads(row["photos_json"] or "[]")
    except json.JSONDecodeError:
        photos = []
    return {
        "date_id": row["date_id"],
        "page_number": row["page_number"],
        "month_id": row["month_id"],
        "year_id": row["year_id"],
        "today_note": row["today_note"] or "",
        "future_note": row["future_note"] or "",
        "future_target_date": row["future_target_date"],
        "future_target_time": row["future_target_time"] or "09:00",
        "future_status": row["future_status"] or "pending",
        "future_completed_at": row["future_completed_at"],
        "photos": photos,
        "updated_at": row["updated_at"],
    }


def _parse_date(value: str, field_name: str) -> date:
    try:
        parsed = date.fromisoformat(value)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid {field_name} format.") from exc
    if parsed.isoformat() != value:
        raise HTTPException(status_code=400, detail=f"Invalid {field_name} format.")
    return parsed


@router.get("/init")
def get_init_state(
    client_date: Optional[str] = Query(default=None),
    client_time: Optional[str] = Query(default=None),
):
    """Return onboarding check, today's page number, entry, due future notes, and habits."""
    now = datetime.now()
    today = _parse_date(client_date, "client_date") if client_date else now.date()
    today_id = today.isoformat()
    if client_time:
        try:
            current_time = datetime_time.fromisoformat(client_time).strftime("%H:%M")
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Invalid client_time format.") from exc
    else:
        current_time = now.strftime("%H:%M")
    page_number = today.timetuple().tm_yday

    with get_connection() as conn:
        all_habits_count = conn.execute("SELECT COUNT(*) FROM habits").fetchone()[0]
        active_rows = conn.execute(
            "SELECT id, name, is_active FROM habits WHERE is_active = 1 ORDER BY id ASC"
        ).fetchall()
        habits = [dict(row) for row in active_rows]

        entry_row = conn.execute(
            """
            SELECT date_id, page_number, month_id, year_id, today_note, future_note,
                   future_target_date, future_target_time, future_status,
                   future_completed_at, photos_json, updated_at
            FROM entries
            WHERE date_id = ?
            """,
            (today_id,),
        ).fetchone()
        entry = _deserialize_entry(entry_row) if entry_row else None

        alert_rows = conn.execute(
            """
            SELECT date_id, page_number, future_note, future_target_date,
                   future_status
            FROM entries
            WHERE future_target_date IS NOT NULL
              AND TRIM(COALESCE(future_note, '')) != ''
              AND future_target_date <= ?
              AND future_status = 'pending'
            ORDER BY date_id ASC
            """,
            (today_id,),
        ).fetchall()
        future_alerts = [dict(row) for row in alert_rows]

        score_rows = conn.execute(
            "SELECT habit_id, score FROM habit_logs WHERE date_id = ?",
            (today_id,),
        ).fetchall()
        habit_scores = {str(row["habit_id"]): row["score"] for row in score_rows}

    return {
        "needs_onboarding": all_habits_count == 0,
        "today_date": today_id,
        "current_time": current_time,
        "page_number": page_number,
        "entry": entry,
        "future_alerts": future_alerts,
        "habits": habits,
        "habit_scores": habit_scores,
    }


@router.post("/entry")
def save_entry(payload: EntrySaveRequest):
    """Save or update a daily entry and its 1-5 habit scores."""
    date_value = payload.client_date or payload.date_id
    if date_value:
        target_date = _parse_date(
            date_value,
            "client_date" if payload.client_date else "date_id",
        )
    else:
        target_date = datetime.now().date()

    date_id = target_date.isoformat()
    page_number = target_date.timetuple().tm_yday
    month_id = date_id[:7]
    year_id = date_id[:4]
    updated_at = int(time.time())
    future_target_date = (
        payload.future_target_date.strip()
        if payload.future_target_date and payload.future_target_date.strip()
        else None
    )
    future_target_time = (
        payload.future_target_time.strip()
        if payload.future_target_time and payload.future_target_time.strip()
        else "09:00"
    )

    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO entries (
                date_id, page_number, month_id, year_id, today_note, future_note,
                future_target_date, future_target_time, future_status,
                future_completed_at, photos_json, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, ?)
            ON CONFLICT(date_id) DO UPDATE SET
                page_number = excluded.page_number,
                month_id = excluded.month_id,
                year_id = excluded.year_id,
                today_note = excluded.today_note,
                future_note = excluded.future_note,
                future_target_date = excluded.future_target_date,
                future_target_time = excluded.future_target_time,
                future_status = CASE
                    WHEN entries.future_note IS NOT excluded.future_note
                      OR entries.future_target_date IS NOT excluded.future_target_date
                      OR entries.future_target_time IS NOT excluded.future_target_time
                    THEN 'pending'
                    ELSE entries.future_status
                END,
                future_completed_at = CASE
                    WHEN entries.future_note IS NOT excluded.future_note
                      OR entries.future_target_date IS NOT excluded.future_target_date
                      OR entries.future_target_time IS NOT excluded.future_target_time
                    THEN NULL
                    ELSE entries.future_completed_at
                END,
                photos_json = excluded.photos_json,
                updated_at = excluded.updated_at
            """,
            (
                date_id,
                page_number,
                month_id,
                year_id,
                payload.today_note,
                payload.future_note,
                future_target_date,
                future_target_time,
                json.dumps(payload.photos),
                updated_at,
            ),
        )
        conn.commit()

        for habit_id_str, score in payload.habit_scores.items():
            if not (1 <= score <= 5):
                continue
            try:
                habit_id = int(habit_id_str)
            except ValueError:
                continue
            conn.execute(
                """
                INSERT INTO habit_logs (date_id, habit_id, score)
                VALUES (?, ?, ?)
                ON CONFLICT(date_id, habit_id) DO UPDATE SET
                    score = excluded.score
                """,
                (date_id, habit_id, score),
            )

        conn.commit()

        saved_row = conn.execute(
            """
            SELECT date_id, page_number, month_id, year_id, today_note, future_note,
                   future_target_date, future_target_time, future_status,
                   future_completed_at, photos_json, updated_at
            FROM entries WHERE date_id = ?
            """,
            (date_id,),
        ).fetchone()
        score_rows = conn.execute(
            """
            SELECT hl.habit_id, hl.score, h.name AS habit_name
            FROM habit_logs hl
            JOIN habits h ON h.id = hl.habit_id
            WHERE hl.date_id = ?
            ORDER BY hl.habit_id ASC
            """,
            (date_id,),
        ).fetchall()
        saved_entry = _deserialize_entry(saved_row)
        saved_entry["habit_scores"] = [
            {
                "habit_id": row["habit_id"],
                "habit_name": row["habit_name"],
                "score": row["score"],
            }
            for row in score_rows
        ]

    return {"status": "ok", **saved_entry}


@router.post("/accomplishments/complete")
def complete_accomplishment(payload: AccomplishmentCompleteRequest):
    """Mark a due future note completed once and preserve its completion timestamp."""
    entry_date = _parse_date(payload.date_id, "date_id")
    today = (
        _parse_date(payload.client_date, "client_date")
        if payload.client_date
        else datetime.now().date()
    )
    completed_at = datetime.now().isoformat(timespec="seconds")

    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT date_id, page_number, future_note, future_target_date,
                   future_status, future_completed_at
            FROM entries
            WHERE date_id = ?
            """,
            (entry_date.isoformat(),),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Future note was not found.")
        if not (row["future_note"] or "").strip():
            raise HTTPException(status_code=409, detail="This entry has no future goal to complete.")
        if not row["future_target_date"] or row["future_target_date"] > today.isoformat():
            raise HTTPException(status_code=409, detail="This future goal is not due yet.")

        if row["future_status"] != "completed":
            cursor = conn.execute(
                """
                UPDATE entries
                SET future_status = 'completed', future_completed_at = ?
                WHERE date_id = ? AND future_status = 'pending'
                """,
                (completed_at, entry_date.isoformat()),
            )
            if cursor.rowcount == 0:
                raise HTTPException(status_code=409, detail="This future goal is no longer pending.")
            conn.commit()

        completed = conn.execute(
            """
            SELECT date_id, page_number, future_note, future_target_date,
                   future_status, future_completed_at
            FROM entries
            WHERE date_id = ?
            """,
            (entry_date.isoformat(),),
        ).fetchone()

    return {"status": "ok", "accomplishment": dict(completed)}


@router.get("/accomplishments")
def get_accomplishments():
    """List all future goals that have been marked complete."""
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT date_id, page_number, future_note, future_target_date, future_completed_at
            FROM entries
            WHERE future_status = 'completed'
              AND TRIM(COALESCE(future_note, '')) != ''
            ORDER BY future_completed_at DESC, date_id DESC
            """
        ).fetchall()
    return {"accomplishments": [dict(row) for row in rows]}


@router.post("/upload")
def upload_photos(files: List[UploadFile] = File(...)):
    """Save 1 or more uploaded images to uploads/ and return their URLs."""
    os.makedirs(UPLOADS_DIR, exist_ok=True)
    urls: List[str] = []
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")

    for idx, upload in enumerate(files):
        original_name = os.path.basename(upload.filename or f"photo_{idx}.jpg")
        safe_name = "".join(
            ch if ch.isalnum() or ch in ("-", "_", ".") else "_"
            for ch in original_name
        )
        filename = f"{stamp}_{idx}_{safe_name}"
        dest_path = os.path.join(UPLOADS_DIR, filename)

        with open(dest_path, "wb") as out_file:
            shutil.copyfileobj(upload.file, out_file)

        urls.append(f"/uploads/{filename}")

    return {"urls": urls}


@router.get("/search")
def jump_to_page(page: Optional[int] = Query(default=None, ge=1, le=366)):
    """Jump directly to entries matching a calendar page_number (1-366)."""
    if page is None:
        return {"results": []}

    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT date_id, page_number, month_id, year_id, today_note, future_note,
                   future_target_date, future_target_time, future_status,
                   future_completed_at, photos_json, updated_at
            FROM entries
            WHERE page_number = ?
            ORDER BY date_id DESC
            """,
            (page,),
        ).fetchall()

    return {"results": [_deserialize_entry(row) for row in rows]}
