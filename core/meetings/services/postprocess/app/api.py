"""The worker's small HTTP surface, for the Terminal's server. Not published to the host; Bearer-protected.

It does NOT decide who may see a meeting: the Terminal checks that against the gateway with the signed-in
person's own key before it calls here, and only then asks for that meeting's id.
"""
from __future__ import annotations

import hmac
import logging
import re
import time
from datetime import datetime
from typing import Any, Optional

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from . import chatprompt, store, timeline
from .config import Settings
from .llm import Llm, LlmError

log = logging.getLogger("postprocess.api")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")


class Tick(BaseModel):
    done: bool


class Rename(BaseModel):
    original: str = Field(max_length=255)             # the transcript's own label ('' = a line with no speaker)
    display: Optional[str] = Field(default=None, max_length=80)   # blank or null = back to the original name


class Ask(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    kind: str = Field(default="general", max_length=20)


def _public(row: dict) -> dict:
    out: dict[str, Any] = {k: v for k, v in row.items() if k != "user_id"}
    for k, v in list(out.items()):
        if isinstance(v, datetime):
            out[k] = v.isoformat()
    return out


async def _timeline(conn, core: dict) -> tuple[Optional[dict], str, list[dict]]:
    """(audio, origin source, lines): the one place a meeting's times are decided, for the page and the chat."""
    rows = await store.timed_rows(conn, core["id"])
    audio, origin, source = timeline.pick_audio(core["recordings"], core["start_epoch"],
                                                rows[0]["start_time"] if rows else None)
    return audio, source, timeline.build_lines(rows, origin)


def router(s: Settings, llm: Llm) -> APIRouter:
    r = APIRouter()

    def guard(authorization: Optional[str] = Header(None)) -> None:
        if not s.api_token:
            raise HTTPException(503, "POSTPROCESS_TOKEN is not set")
        bearer = (authorization or "").removeprefix("Bearer ").strip()
        if not hmac.compare_digest(bearer, s.api_token):
            raise HTTPException(401, "invalid token")

    @r.get("/postprocess", dependencies=[Depends(guard)])
    async def light(ids: str = ""):
        """Status and title for several meetings at once (the Recorded list)."""
        try:
            wanted = sorted({int(x) for x in ids.split(",") if x.strip()})[:200]
        except ValueError:
            raise HTTPException(422, "ids must be a comma-separated list of numbers") from None
        if not wanted:
            return {"items": []}
        async with store.connect(s) as conn:
            return {"items": [_public(x) for x in await store.get_light(conn, wanted)]}

    @r.get("/postprocess/{meeting_id}", dependencies=[Depends(guard)])
    async def full(meeting_id: int):
        async with store.connect(s) as conn:
            row = await store.get_row(conn, meeting_id)
        if not row:
            raise HTTPException(404, "no result for this meeting (yet)")
        return _public(row)

    @r.post("/postprocess/{meeting_id}/retry", dependencies=[Depends(guard)])
    async def retry(meeting_id: int):
        async with store.connect(s) as conn:
            if not await store.requeue(conn, meeting_id):
                raise HTTPException(409, "only a completed meeting that is not being processed can be queued")
        return {"queued": True}

    @r.patch("/postprocess/{meeting_id}/action-items/{item_id}", dependencies=[Depends(guard)])
    async def tick(meeting_id: int, item_id: str, body: Tick):
        async with store.connect(s) as conn:
            items = await store.set_item_done(conn, meeting_id, item_id, body.done)
        if items is None:
            raise HTTPException(404, "no such meeting or action item")
        return {"action_items": items}

    # ── the detail view ───────────────────────────────────────────────────────────────────────────
    @r.get("/detail/{meeting_id}", dependencies=[Depends(guard)])
    async def detail(meeting_id: int):
        """Everything the detail view draws, from one place: the timed lines (speaker names as aliased), the
        speakers, and the recording to play with where its t = 0 is."""
        async with store.connect(s) as conn:
            core = await store.meeting_core(conn, meeting_id)
            if not core:
                raise HTTPException(404, "no such meeting")
            audio, source, lines = await _timeline(conn, core)
        return {
            "meeting_id": meeting_id, "status": core["status"], "platform": core["platform"],
            "audio": audio, "origin_source": source, "lines": lines, "speakers": timeline.speakers_of(lines),
        }

    @r.put("/speakers/{meeting_id}", dependencies=[Depends(guard)])
    async def rename(meeting_id: int, body: Rename):
        """Give a speaker a display name (or take it away). The transcript rows are never changed."""
        display = _CONTROL.sub("", body.display).strip() if body.display is not None else None
        async with store.connect(s) as conn:
            if not await store.set_alias(conn, meeting_id, body.original, display):
                raise HTTPException(404, "no speaker with that name in this meeting")
        log.info("meeting=%d speaker alias %s", meeting_id, "removed" if not display else "set")
        return {"ok": True}

    # ── the per-meeting chat ──────────────────────────────────────────────────────────────────────
    @r.get("/chat/{meeting_id}", dependencies=[Depends(guard)])
    async def chat_history(meeting_id: int):
        async with store.connect(s) as conn:
            msgs = await store.chat_history(conn, meeting_id)
        return {"messages": [_public(m) for m in msgs]}

    @r.post("/chat/{meeting_id}", dependencies=[Depends(guard)])
    async def chat(meeting_id: int, body: Ask):
        """Answer one question about one meeting from its transcript and notes, as a text stream. The question
        and the COMPLETE answer are stored together; an answer that is cut short is not."""
        if not s.llm_ready:
            raise HTTPException(503, "no model is configured")
        question = _CONTROL.sub(" ", body.question).strip()
        if not question:
            raise HTTPException(422, "empty question")
        t0 = time.monotonic()
        async with store.connect(s) as conn:
            core = await store.meeting_core(conn, meeting_id)
            if not core:
                raise HTTPException(404, "no such meeting")
            _, _, lines = await _timeline(conn, core)
            if not lines:
                raise HTTPException(422, "this meeting has no transcript to ask about")
            notes = await store.get_row(conn, meeting_id)
            history = await store.chat_history(conn, meeting_id, 12)
        messages, _ = chatprompt.build_messages(body.kind, lines, notes, history, question, s.max_transcript_chars)
        stream = llm.stream(messages)
        try:                                   # the first read tells us whether the model will answer at all
            first = await stream.__anext__()
        except StopAsyncIteration:
            raise HTTPException(502, "the model returned no text") from None
        except LlmError as e:
            log.warning("chat meeting=%d model error: %s", meeting_id, e.code)
            raise HTTPException(502, e.code) from None

        async def body_iter():
            parts, whole = [first], True
            yield first
            try:
                async for piece in stream:
                    parts.append(piece)
                    yield piece
            except LlmError as e:
                whole = False
                log.warning("chat meeting=%d cut short: %s", meeting_id, e.code)
            answer = "".join(parts)
            if whole and answer.strip():
                async with store.connect(s) as conn:
                    await store.add_chat_pair(conn, meeting_id, core["user_id"], question, answer, s.llm_model)
                cited, valid = chatprompt.citation_report(answer, lines)
                # counts and timings only: never the question, the answer or the transcript
                log.info("chat meeting=%d answered chars=%d citations=%d real=%d ms=%d", meeting_id, len(answer),
                         cited, valid, int((time.monotonic() - t0) * 1000))

        return StreamingResponse(body_iter(), media_type="text/plain; charset=utf-8",
                                 headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})

    return r
