"""Routes for managing habits and querying daily/weekly/monthly habit score graphs."""

from collections import defaultdict
from datetime import date
import re
from typing import List, Literal, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from database import DEFAULT_HABIT_COLORS, get_connection

router = APIRouter(prefix="/api/habits", tags=["habits"])


class HabitUpdateRequest(BaseModel):
    action: Literal["add", "rename", "toggle", "set_color", "edit"]
    id: Optional[int] = None
    name: Optional[str] = None
    names: Optional[List[str]] = None
    is_active: Optional[int] = None
    color_hex: Optional[str] = None


def _validated_color(color_hex: Optional[str]) -> Optional[str]:
    if color_hex is None:
        return None
    if not re.fullmatch(r"#[0-9A-Fa-f]{6}", color_hex):
        raise HTTPException(status_code=400, detail="Habit color must be a 6-digit hex value.")
    return color_hex.upper()


@router.get("/all")
def list_all_habits():
    """Return all habits (both active and archived)."""
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, name, is_active, color_hex FROM habits ORDER BY id ASC"
        ).fetchall()
    return {"habits": [dict(row) for row in rows]}


@router.post("/update")
def update_habit(payload: HabitUpdateRequest):
    """Add, rename, or toggle active/archived status of habits."""
    color_hex = _validated_color(payload.color_hex)
    with get_connection() as conn:
        if payload.action == "add":
            raw_names: List[str] = []
            if payload.names:
                raw_names.extend(payload.names)
            if payload.name:
                raw_names.append(payload.name)
            cleaned = [n.strip() for n in raw_names if n and n.strip()]
            if not cleaned:
                raise HTTPException(status_code=400, detail="Habit name is required.")

            created = []
            next_id = conn.execute(
                "SELECT COALESCE(MAX(id), 0) + 1 FROM habits"
            ).fetchone()[0]
            for name in cleaned:
                color = color_hex or DEFAULT_HABIT_COLORS[
                    (next_id + len(created) - 1) % len(DEFAULT_HABIT_COLORS)
                ]
                cur = conn.execute(
                    "INSERT INTO habits (name, is_active, color_hex) VALUES (?, 1, ?)",
                    (name, color),
                )
                created.append(
                    {"id": cur.lastrowid, "name": name, "is_active": 1, "color_hex": color}
                )
            conn.commit()
            return {"status": "ok", "habits": created}

        if payload.id is None:
            raise HTTPException(status_code=400, detail="Habit id is required.")

        if payload.action == "rename":
            new_name = (payload.name or "").strip()
            if not new_name:
                raise HTTPException(status_code=400, detail="New habit name is required.")
            conn.execute(
                "UPDATE habits SET name = ? WHERE id = ?",
                (new_name, payload.id),
            )
            conn.commit()
            return {"status": "ok"}

        if payload.action == "toggle":
            if payload.is_active is not None:
                next_state = 1 if payload.is_active else 0
                conn.execute(
                    "UPDATE habits SET is_active = ? WHERE id = ?",
                    (next_state, payload.id),
                )
            else:
                conn.execute(
                    "UPDATE habits SET is_active = CASE WHEN is_active = 1 THEN 0 ELSE 1 END WHERE id = ?",
                    (payload.id,),
                )
            conn.commit()
            return {"status": "ok"}

        if payload.action == "set_color":
            if color_hex is None:
                raise HTTPException(status_code=400, detail="Habit color is required.")
            cursor = conn.execute(
                "UPDATE habits SET color_hex = ? WHERE id = ?",
                (color_hex, payload.id),
            )
            if cursor.rowcount == 0:
                raise HTTPException(status_code=404, detail="Habit was not found.")
            conn.commit()
            return {"status": "ok", "color_hex": color_hex}

        if payload.action == "edit":
            new_name = (payload.name or "").strip()
            if not new_name:
                raise HTTPException(status_code=400, detail="Habit name is required.")
            if color_hex is None:
                raise HTTPException(status_code=400, detail="Habit color is required.")
            cursor = conn.execute(
                "UPDATE habits SET name = ?, color_hex = ? WHERE id = ?",
                (new_name, color_hex, payload.id),
            )
            if cursor.rowcount == 0:
                raise HTTPException(status_code=404, detail="Habit was not found.")
            conn.commit()
            return {"status": "ok", "name": new_name, "color_hex": color_hex}

    raise HTTPException(status_code=400, detail="Unsupported action.")


@router.get("/graph")
def get_habit_graph(
    habit_id: int = Query(...),
    range: Literal["daily", "weekly", "monthly"] = Query(default="daily"),
):
    """Return a habit's name, color, and 1-5 scores (daily, weekly ISO, or monthly)."""
    with get_connection() as conn:
        habit = conn.execute(
            "SELECT name, color_hex FROM habits WHERE id = ?",
            (habit_id,),
        ).fetchone()
        if habit is None:
            raise HTTPException(status_code=404, detail="Habit was not found.")
        metadata = {
            "name": habit["name"],
            "color_hex": habit["color_hex"] or DEFAULT_HABIT_COLORS[0],
        }

        if range == "daily":
            rows = conn.execute(
                """
                SELECT date_id AS label, score AS value
                FROM habit_logs
                WHERE habit_id = ?
                ORDER BY date_id ASC
                """,
                (habit_id,),
            ).fetchall()
            return {
                **metadata,
                "labels": [row["label"] for row in rows],
                "values": [row["value"] for row in rows],
            }

        if range == "weekly":
            rows = conn.execute(
                """
                SELECT date_id, score
                FROM habit_logs
                WHERE habit_id = ?
                ORDER BY date_id ASC
                """,
                (habit_id,),
            ).fetchall()
            buckets: dict[str, list[int]] = defaultdict(list)
            for row in rows:
                iso = date.fromisoformat(row["date_id"]).isocalendar()
                week_label = f"{iso.year}-W{iso.week:02d}"
                buckets[week_label].append(row["score"])
            labels = sorted(buckets.keys())
            values = [round(sum(buckets[lbl]) / len(buckets[lbl]), 2) for lbl in labels]
            return {**metadata, "labels": labels, "values": values}

        # monthly
        rows = conn.execute(
            """
            SELECT substr(date_id, 1, 7) AS label, ROUND(AVG(score), 2) AS value
            FROM habit_logs
            WHERE habit_id = ?
            GROUP BY substr(date_id, 1, 7)
            ORDER BY label ASC
            """,
            (habit_id,),
        ).fetchall()
        return {
            **metadata,
            "labels": [row["label"] for row in rows],
            "values": [row["value"] for row in rows],
        }
