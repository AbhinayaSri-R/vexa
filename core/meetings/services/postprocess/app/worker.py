"""The loop: find a completed meeting that needs a result, make it, store it, move on.

What it logs: meeting ids, statuses, counts and timings. Never transcript text, never a summary, never a
model reply, and never an exception's message (those can carry content); only the exception's class.
"""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Optional

from . import contract, store
from .config import Settings
from .llm import Llm, LlmError

log = logging.getLogger("postprocess.worker")


def too_short_message(lines: int, minimum: int) -> str:
    if lines == 0:
        return "Nothing was captured in this meeting, so there is nothing to summarise."
    return (f"Too short to summarise: {lines} transcript line{'' if lines == 1 else 's'} captured, "
            f"a summary needs at least {minimum}.")


def merge_ticks(old: list[dict], new: list[dict]) -> list[dict]:
    """A regenerated list keeps the ticks the person already made on items that are still there."""
    ticked = {contract.norm(i.get("text", "")) for i in old if i.get("done")}
    for i in new:
        if contract.norm(i["text"]) in ticked:
            i["done"] = True
    return new


def clip(text: str, limit: int) -> tuple[str, bool]:
    """Cut on a line boundary so a quote is never split."""
    if len(text) <= limit:
        return text, False
    cut = text.rfind("\n", 0, limit)
    return text[: cut if cut > 0 else limit], True


class Worker:
    def __init__(self, s: Settings, llm: Llm):
        self.s, self.llm = s, llm
        self.last_tick: float = 0.0

    async def run(self, stop: asyncio.Event) -> None:
        log.info("worker started (poll %ss, settle %ss, model configured: %s)", self.s.poll_s, self.s.settle_s,
                 self.s.llm_ready)
        while not stop.is_set():
            busy = False
            try:
                busy = await self.tick()
            except Exception as e:  # the loop must outlive any one failure; the class is enough to act on
                log.error("tick failed: %s", type(e).__name__)
            self.last_tick = time.time()
            if not busy:
                try:
                    await asyncio.wait_for(stop.wait(), timeout=self.s.poll_s)
                except asyncio.TimeoutError:
                    pass

    async def tick(self) -> bool:
        """One unit of work. True when there may be more (so the loop does not sleep)."""
        async with store.connect(self.s) as conn:
            job = await store.next_job(conn, self.s)
            if job is None:
                return False
            if not job["claimed"]:
                return True
            await self.process(conn, job)
            return True

    async def process(self, conn, job: dict) -> None:
        mid, t0 = job["id"], time.monotonic()
        rows = await store.transcript_rows(conn, mid)
        corpus = contract.Corpus.from_rows(rows)
        given = job["given_title"]
        hint = "calendar" if job["from_calendar"] and given else ("planned" if given else None)

        if corpus.lines < self.s.min_lines:
            title, src = (given, hint) if given else (None, None)
            await store.finish_skipped(conn, mid, message=too_short_message(corpus.lines, self.s.min_lines),
                                       lines=corpus.lines, title=title, title_source=src,
                                       names_hash=job["names_hash"])
            log.info("meeting=%d status=skipped lines=%d ms=%d", mid, corpus.lines, _ms(t0))
            return

        if not self.s.llm_ready:
            await store.release_unconfigured(conn, mid, retry_in_s=300)
            log.warning("meeting=%d status=pending reason=model-not-configured", mid)
            return

        transcript, truncated = clip(contract.format_transcript(rows), self.s.max_transcript_chars)
        messages = [
            {"role": "system", "content": contract.SYSTEM_PROMPT},
            {"role": "user", "content": f"Transcript ({corpus.lines} lines):\n\n{transcript}"},
        ]
        try:
            result, report, model = await self._ask(messages, corpus)
        except (LlmError, contract.InvalidOutput) as e:
            retryable = e.retryable if isinstance(e, LlmError) else True
            code = e.code if isinstance(e, LlmError) else "the model's reply did not match the required format"
            give_up = (not retryable) or job["attempts"] >= self.s.max_attempts
            retry_in = None if give_up else self.s.backoff_s * (2 ** (job["attempts"] - 1))
            await store.finish_failed(conn, mid, message=code, retry_in_s=retry_in)
            log.warning("meeting=%d status=failed attempts=%d retry_in=%s reason=%s ms=%d", mid, job["attempts"],
                        "never" if retry_in is None else int(retry_in), code, _ms(t0))
            return

        title, src = contract.choose_title(given, hint, result.title)
        previous = await store.previous_action_items(conn, mid)
        actions = merge_ticks(previous, result.action_items)
        note = "Long meeting: only the first part of the transcript was summarised." if truncated else None
        await store.finish_done(conn, mid, title=title, title_source=src, summary=result.summary,
                                key_points=result.key_points, action_items=actions, decisions=result.decisions,
                                followup=result.followup, model=model, lines=corpus.lines, message=note,
                                names_hash=job["names_hash"])
        log.info("meeting=%d status=done lines=%d actions=%d decisions=%d title=%s dropped=%s attempts=%d ms=%d",
                 mid, corpus.lines, len(actions), len(result.decisions), src, report.as_dict(), job["attempts"],
                 _ms(t0))

    async def _ask(self, messages: list[dict], corpus: contract.Corpus):
        """Ask once; if the reply breaks the contract, show the model the exact error and ask once more."""
        reply, model = await self.llm.complete(messages)
        try:
            result, report = contract.validate(contract.parse_model_text(reply), corpus)
            return result, report, model
        except contract.InvalidOutput as first:
            retry = messages + [{"role": "assistant", "content": reply},
                                {"role": "user", "content": contract.retry_message(first)}]
            reply, model = await self.llm.complete(retry)
            result, report = contract.validate(contract.parse_model_text(reply), corpus)   # a 2nd failure propagates
            return result, report, model


def _ms(t0: float) -> int:
    return int((time.monotonic() - t0) * 1000)
