"""Optional BYOK AI integration (Gemini, OpenAI, Groq) using stdlib urllib."""

import json
import logging
from typing import Literal, Optional
import urllib.error
import urllib.request

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel

from database import get_connection
from routes.archive import resolve_date_bounds

router = APIRouter(prefix="/api/ai", tags=["ai"])
logger = logging.getLogger(__name__)


class CheckEntryRequest(BaseModel):
    provider: Literal["gemini", "openai", "groq"] = "gemini"
    date_id: str
    today_note: str


class RecapAiRequest(BaseModel):
    provider: Literal["gemini", "openai", "groq"] = "gemini"
    scope: Literal["week", "month"]
    value: str


class AiKeyTestRequest(BaseModel):
    provider: Optional[Literal["gemini", "openai", "groq"]] = None


def _call_gemini_model(api_key: str, prompt: str, model: str) -> str:
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"{model}:generateContent?key={api_key}"
    )
    body = json.dumps({"contents": [{"parts": [{"text": prompt}]}]}).encode("utf-8")
    req = urllib.request.Request(
        url, data=body, headers={"Content-Type": "application/json"}, method="POST"
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return data["candidates"][0]["content"]["parts"][0]["text"]


def _upstream_http_error(provider: str, api_key: str, exc: urllib.error.HTTPError) -> HTTPException:
    response_error = exc.read().decode("utf-8", errors="replace").strip()
    if api_key:
        response_error = response_error.replace(api_key, "[REDACTED]")
    detail = response_error or str(exc.reason)
    logger.error("AI provider %s returned HTTP %s: %s", provider, exc.code, detail)
    return HTTPException(
        status_code=502,
        detail=f"AI provider returned HTTP {exc.code}: {detail}",
    )


def _call_llm(provider: str, api_key: str, prompt: str) -> str:
    """Send a prompt to the selected provider without logging the user's API key."""
    try:
        if provider == "gemini":
            try:
                return _call_gemini_model(api_key, prompt, "gemini-2.5-flash")
            except urllib.error.HTTPError as exc:
                if exc.code != 404:
                    raise
                return _call_gemini_model(api_key, prompt, "gemini-2.0-flash")

        if provider == "openai":
            url = "https://api.openai.com/v1/chat/completions"
            model = "gpt-4o-mini"
        elif provider == "groq":
            url = "https://api.groq.com/openai/v1/chat/completions"
            model = "llama-3.3-70b-versatile"
        else:
            raise HTTPException(status_code=400, detail="Unsupported AI provider.")

        body = json.dumps(
            {
                "model": model,
                "messages": [{"role": "user", "content": prompt}],
                "response_format": {"type": "json_object"},
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=body,
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return data["choices"][0]["message"]["content"]
    except urllib.error.HTTPError as exc:
        raise _upstream_http_error(provider, api_key, exc) from exc


@router.post("/check-entry")
def check_entry_goals(
    payload: CheckEntryRequest,
    x_user_api_key: Optional[str] = Header(default=None, alias="X-User-Api-Key"),
    x_ai_provider: Optional[Literal["gemini", "openai", "groq"]] = Header(
        default=None, alias="X-Ai-Provider"
    ),
):
    """Compare today_note against recent future_note goals to spot crushed wins."""
    if not x_user_api_key or not payload.today_note.strip():
        return {"crushed": False}

    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT date_id, page_number, future_note
            FROM entries
            WHERE TRIM(COALESCE(future_note, '')) != ''
              AND date_id < ?
            ORDER BY date_id DESC
            LIMIT 10
            """,
            (payload.date_id,),
        ).fetchall()

    if not rows:
        return {"crushed": False}

    goals_text = "\n".join(
        f"- Page {r['page_number']} ({r['date_id']}): {r['future_note']}" for r in rows
    )
    prompt = (
        "You are a concise journal assistant. Compare Today's Note against the user's recent Future Notes.\n"
        "Return ONLY JSON: {\"crushed\": boolean, \"matched_page\": number|null, \"win_summary\": string}.\n"
        f"Recent Future Notes:\n{goals_text}\n\n"
        f"Today's Note:\n{payload.today_note}"
    )

    try:
        raw = _call_llm(x_ai_provider or payload.provider, x_user_api_key.strip(), prompt)
        parsed = json.loads(raw)
        return {
            "crushed": bool(parsed.get("crushed", False)),
            "matched_page": parsed.get("matched_page"),
            "win_summary": parsed.get("win_summary", ""),
        }
    except urllib.error.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"LLM provider returned {exc.code}.") from exc
    except HTTPException:
        raise
    except (KeyError, IndexError, TypeError, ValueError, urllib.error.URLError) as exc:
        raise HTTPException(status_code=502, detail="Could not check past goals.") from exc


@router.post("/recap")
def generate_ai_recap(
    payload: RecapAiRequest,
    x_user_api_key: Optional[str] = Header(default=None, alias="X-User-Api-Key"),
    x_ai_provider: Optional[Literal["gemini", "openai", "groq"]] = Header(
        default=None, alias="X-Ai-Provider"
    ),
):
    """Generate a 3-bullet highlight summary + GOAL CRUSHED wins list for a week or month."""
    if not x_user_api_key or not x_user_api_key.strip():
        raise HTTPException(status_code=400, detail="API key header X-User-Api-Key is required.")

    start_date, end_date, _ = resolve_date_bounds(payload.scope, payload.value.strip())
    with get_connection() as conn:
        entries = conn.execute(
            """
            SELECT date_id, page_number, today_note
            FROM entries
            WHERE date_id BETWEEN ? AND ?
            ORDER BY page_number ASC
            """,
            (start_date, end_date),
        ).fetchall()

        habits = conn.execute(
            """
            SELECT h.name, ROUND(AVG(hl.score), 2) AS avg_score
            FROM habit_logs hl
            JOIN habits h ON h.id = hl.habit_id
            WHERE hl.date_id BETWEEN ? AND ?
            GROUP BY h.id
            """,
            (start_date, end_date),
        ).fetchall()

    notes_text = "\n".join(
        f"Page {e['page_number']} ({e['date_id']}): {e['today_note']}"
        for e in entries
        if (e["today_note"] or "").strip()
    ) or "(No notes written)"
    habits_text = ", ".join(f"{h['name']}: {h['avg_score']}/5" for h in habits) or "None"

    prompt = (
        f"Summarize this {payload.scope} ({payload.value}) journal.\n"
        "Return ONLY JSON: {\"bullets\": [\"...\", \"...\", \"...\"], \"wins\": [\"...\"]}.\n"
        f"Habit Averages: {habits_text}\n"
        f"Journal Notes:\n{notes_text}"
    )

    try:
        raw = _call_llm(x_ai_provider or payload.provider, x_user_api_key.strip(), prompt)
        parsed = json.loads(raw)
        result = {
            "bullets": parsed.get("bullets", [])[:3],
            "wins": parsed.get("wins", []),
        }
    except HTTPException:
        raise
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        raise HTTPException(status_code=502, detail="Could not generate AI recap.") from exc
    except (urllib.error.URLError, TimeoutError) as exc:
        raise HTTPException(status_code=502, detail="Could not connect to the AI provider.") from exc

    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO period_summaries (period_id, scope, ai_wrap)
            VALUES (?, ?, ?)
            ON CONFLICT(period_id) DO UPDATE SET ai_wrap = excluded.ai_wrap
            """,
            (payload.value.strip(), payload.scope, json.dumps(result)),
        )
        conn.commit()

    return result


@router.post("/test")
@router.post("/test-key", include_in_schema=False)
def test_ai_key(
    payload: AiKeyTestRequest,
    x_user_api_key: Optional[str] = Header(default=None, alias="X-User-Api-Key"),
    x_ai_provider: Optional[Literal["gemini", "openai", "groq"]] = Header(
        default=None, alias="X-Ai-Provider"
    ),
):
    """Check a BYOK key with a minimal request to the selected provider."""
    if not x_user_api_key or not x_user_api_key.strip():
        raise HTTPException(status_code=400, detail="Save an API key before testing it.")

    provider = x_ai_provider or payload.provider or "gemini"
    try:
        response = _call_llm(
            provider,
            x_user_api_key.strip(),
            'Return only this JSON object: {"ok": true}.',
        )
        if json.loads(response).get("ok") is not True:
            raise HTTPException(status_code=502, detail="Provider returned an invalid test response.")
    except HTTPException:
        raise
    except (urllib.error.URLError, TimeoutError) as exc:
        logger.error("Could not connect to AI provider %s: %s", provider, exc)
        raise HTTPException(status_code=502, detail="Could not connect to the LLM provider.") from exc
    except (AttributeError, TypeError, ValueError) as exc:
        raise HTTPException(status_code=502, detail="Provider returned an invalid test response.") from exc

    return {"status": "ok", "provider": provider}
