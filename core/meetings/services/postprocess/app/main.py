"""uvicorn entry: `uvicorn app.main:app`. Starts the worker loop beside the API."""
from __future__ import annotations

import asyncio
import logging
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI

from . import api, config, store
from .llm import Llm
from .worker import Worker

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)     # its INFO lines carry request URLs; nothing here needs them

settings = config.load()
worker = Worker(settings, Llm(settings))
_stop = asyncio.Event()


@asynccontextmanager
async def lifespan(_: FastAPI):
    await store.ensure_schema(settings)
    task = asyncio.create_task(worker.run(_stop))
    try:
        yield
    finally:
        _stop.set()
        await task


app = FastAPI(title="meeting-postprocess", lifespan=lifespan)
app.include_router(api.router(settings, worker.llm))


@app.get("/health")
async def health():
    age = None if not worker.last_tick else round(time.time() - worker.last_tick, 1)
    return {"status": "ok", "model_configured": settings.llm_ready, "seconds_since_last_poll": age}
