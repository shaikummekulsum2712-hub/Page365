"""FastAPI application entrypoint for PAGE 365."""

from contextlib import asynccontextmanager
import os

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from database import STATIC_DIR, UPLOADS_DIR, init_db
from routes.ai import router as ai_router
from routes.archive import router as archive_router
from routes.entries import router as entries_router
from routes.habits import router as habits_router


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(title="PAGE 365", lifespan=lifespan)

os.makedirs(STATIC_DIR, exist_ok=True)
os.makedirs(UPLOADS_DIR, exist_ok=True)

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
app.mount("/uploads", StaticFiles(directory=UPLOADS_DIR), name="uploads")

app.include_router(entries_router)
app.include_router(habits_router)
app.include_router(archive_router)
app.include_router(ai_router)


@app.get("/health")
def health_check():
    return {"status": "ok"}


@app.get("/sw.js", include_in_schema=False)
def serve_service_worker():
    return FileResponse(
        os.path.join(STATIC_DIR, "sw.js"),
        media_type="application/javascript",
        headers={"Service-Worker-Allowed": "/", "Cache-Control": "no-cache"},
    )


@app.get("/")
def serve_index():
    """Serve the single-page frontend shell."""
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))


app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static-root")
