"""All SQL for the post-meeting worker. The shared `meetings` and `transcriptions` tables are only READ;
the one table written is this service's own `meeting_postprocess`.

A row is CLAIMED with one INSERT ... ON CONFLICT ... WHERE statement, so two workers can never both take
the same meeting, a finished row is never retaken, and a crashed worker's row is retaken once its lease
(`locked_until`) has run out.
"""
from __future__ import annotations

import asyncio
import logging
import os
from contextlib import asynccontextmanager
from typing import Any, Optional

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from .config import Settings

log = logging.getLogger("postprocess.store")
SCHEMA_SQL = os.path.join(os.path.dirname(__file__), "..", "schema.sql")


@asynccontextmanager
async def connect(s: Settings):
    conn = await psycopg.AsyncConnection.connect(s.dsn, autocommit=True, row_factory=dict_row)
    try:
        yield conn
    finally:
        await conn.close()


async def ensure_schema(s: Settings, attempts: int = 60) -> None:
    """Create this service's table. Waits for admin-api to have made the `meetings` table it refers to."""
    for n in range(attempts):
        try:
            async with connect(s) as conn:
                row = await (await conn.execute("SELECT to_regclass('public.meetings') AS t, "
                                                "to_regclass('public.transcriptions') AS x")).fetchone()
                if row and row["t"] and row["x"]:
                    with open(SCHEMA_SQL, encoding="utf-8") as f:
                        await conn.execute(f.read())
                    log.info("schema ready")
                    return
                log.info("waiting for the shared schema (attempt %d)", n + 1)
        except psycopg.OperationalError as e:
            log.info("database not ready (%s)", type(e).__name__)
        await asyncio.sleep(3)
    raise RuntimeError("shared schema never appeared")


# ── the queue ─────────────────────────────────────────────────────────────────────────────────────
# A fingerprint of the speaker names in force for meeting `m` (a rename changes it). No aliases = md5('').
_NAMES = r"""COALESCE((SELECT md5(string_agg(a.original || E'\x1f' || a.display, E'\x1e' ORDER BY a.original))
                          FROM meeting_speaker_alias a WHERE a.meeting_id = m.id), md5(''))"""

_ELIGIBLE = f"""
      p.meeting_id IS NULL
   OR (p.status = 'pending' AND (p.next_attempt_at IS NULL OR p.next_attempt_at <= now()))
   OR (p.status = 'failed' AND p.next_attempt_at IS NOT NULL AND p.next_attempt_at <= now())
   OR (p.status = 'processing' AND p.locked_until < now())
   OR (p.status IN ('done', 'skipped')
       AND (p.transcript_lines IS DISTINCT FROM COALESCE(t.c, 0) OR p.names_hash IS DISTINCT FROM {_NAMES}))
"""

_CANDIDATE = f"""
SELECT m.id, m.user_id,
       NULLIF(btrim(m.data->>'title'), '')                    AS given_title,
       (m.data ? 'calendar_sources' OR m.data ? 'calendar_uid') AS from_calendar,
       COALESCE(t.c, 0)                                        AS lines,
       {_NAMES}                                                AS names_hash
  FROM meetings m
  LEFT JOIN meeting_postprocess p ON p.meeting_id = m.id
  LEFT JOIN (SELECT meeting_id, count(*) AS c FROM transcriptions
              WHERE btrim(text) <> '' GROUP BY meeting_id) t ON t.meeting_id = m.id
 WHERE m.status = 'completed'
   AND m.end_time IS NOT NULL
   AND m.end_time < (now() AT TIME ZONE 'utc') - make_interval(secs => %(settle)s)
   AND ({_ELIGIBLE})
 ORDER BY m.id
 LIMIT 1
"""

_CLAIM = """
INSERT INTO meeting_postprocess AS p (meeting_id, user_id, status, attempts, locked_until, started_at)
VALUES (%(id)s, %(user)s, 'processing', 1, now() + make_interval(secs => %(lease)s), now())
ON CONFLICT (meeting_id) DO UPDATE
   SET status = 'processing',
       attempts = CASE WHEN p.status IN ('done', 'skipped') THEN 1 ELSE p.attempts + 1 END,
       locked_until = EXCLUDED.locked_until, started_at = now(), updated_at = now(), message = NULL
 WHERE (p.status = 'pending' AND (p.next_attempt_at IS NULL OR p.next_attempt_at <= now()))
    OR (p.status = 'failed' AND p.next_attempt_at IS NOT NULL AND p.next_attempt_at <= now())
    OR (p.status = 'processing' AND p.locked_until < now())
    OR (p.status IN ('done', 'skipped')
        AND (p.transcript_lines IS DISTINCT FROM %(lines)s OR p.names_hash IS DISTINCT FROM %(names)s))
RETURNING attempts
"""


async def next_job(conn, s: Settings) -> Optional[dict]:
    """The next meeting that needs work, claimed for this worker; None when there is nothing to do."""
    cand = await (await conn.execute(_CANDIDATE, {"settle": s.settle_s})).fetchone()
    if not cand:
        return None
    got = await (await conn.execute(_CLAIM, {"id": cand["id"], "user": cand["user_id"], "lease": s.lease_s,
                                             "lines": cand["lines"], "names": cand["names_hash"]})).fetchone()
    if not got:
        return {"claimed": False}                     # someone else took it first; look again
    return {"claimed": True, "attempts": got["attempts"], **cand}


async def transcript_rows(conn, meeting_id: int) -> list[tuple[Optional[str], str]]:
    """(speaker as the person named them, text) in time order: a renamed speaker is read under the new name,
    so the summary is written with it. The stored rows are not touched."""
    cur = await conn.execute(
        """SELECT COALESCE(a.display, t.speaker) AS speaker, t.text
             FROM transcriptions t
             LEFT JOIN meeting_speaker_alias a ON a.meeting_id = t.meeting_id AND a.original = COALESCE(t.speaker, '')
            WHERE t.meeting_id = %s ORDER BY t.start_time, t.id""", (meeting_id,))
    return [(r["speaker"], r["text"]) async for r in cur]


async def previous_action_items(conn, meeting_id: int) -> list[dict]:
    row = await (await conn.execute("SELECT action_items FROM meeting_postprocess WHERE meeting_id = %s",
                                    (meeting_id,))).fetchone()
    return list(row["action_items"] or []) if row else []


# ── outcomes ──────────────────────────────────────────────────────────────────────────────────────
async def finish_done(conn, meeting_id: int, *, title: str, title_source: str, summary: str, key_points: list,
                      action_items: list, decisions: list, followup: Optional[dict], model: str,
                      lines: int, message: Optional[str], names_hash: str) -> None:
    await conn.execute(
        """UPDATE meeting_postprocess SET status = 'done', title = %s, title_source = %s, summary = %s,
                  key_points = %s, action_items = %s, decisions = %s, followup = %s, model = %s, message = %s,
                  transcript_lines = %s, names_hash = %s, next_attempt_at = NULL, locked_until = NULL,
                  finished_at = now(), updated_at = now()
            WHERE meeting_id = %s""",
        (title, title_source, summary, Jsonb(key_points), Jsonb(action_items), Jsonb(decisions),
         Jsonb(followup) if followup is not None else None, model, message, lines, names_hash, meeting_id))


async def finish_skipped(conn, meeting_id: int, *, message: str, lines: int,
                         title: Optional[str], title_source: Optional[str], names_hash: str) -> None:
    await conn.execute(
        """UPDATE meeting_postprocess SET status = 'skipped', message = %s, transcript_lines = %s,
                  title = %s, title_source = %s, summary = NULL, key_points = '[]'::jsonb,
                  action_items = '[]'::jsonb, decisions = '[]'::jsonb, followup = NULL, model = NULL,
                  names_hash = %s, next_attempt_at = NULL, locked_until = NULL, finished_at = now(),
                  updated_at = now()
            WHERE meeting_id = %s""",
        (message, lines, title, title_source, names_hash, meeting_id))


async def finish_failed(conn, meeting_id: int, *, message: str, retry_in_s: Optional[float]) -> None:
    """`retry_in_s` None = give up until someone asks again (the row keeps its message)."""
    await conn.execute(
        """UPDATE meeting_postprocess SET status = 'failed', message = %s, locked_until = NULL,
                  next_attempt_at = CASE WHEN %s::float8 IS NULL THEN NULL
                                         ELSE now() + make_interval(secs => %s::float8) END,
                  finished_at = now(), updated_at = now()
            WHERE meeting_id = %s""",
        (message, retry_in_s, retry_in_s, meeting_id))


async def release_unconfigured(conn, meeting_id: int, *, retry_in_s: float) -> None:
    """No model is configured yet: put the row back without spending one of its attempts."""
    await conn.execute(
        """UPDATE meeting_postprocess SET status = 'pending', attempts = GREATEST(attempts - 1, 0),
                  next_attempt_at = now() + make_interval(secs => %s::float8), locked_until = NULL,
                  message = 'No model is configured for summaries (SUMMARY_LLM_*).', updated_at = now()
            WHERE meeting_id = %s""", (retry_in_s, meeting_id))


# ── what the API reads and writes ─────────────────────────────────────────────────────────────────
_FULL = ("meeting_id, user_id, status, attempts, title, title_source, summary, key_points, action_items, "
         "decisions, followup, model, message, transcript_lines, created_at, updated_at, finished_at")


async def get_row(conn, meeting_id: int) -> Optional[dict]:
    return await (await conn.execute(f"SELECT {_FULL} FROM meeting_postprocess WHERE meeting_id = %s",
                                     (meeting_id,))).fetchone()


async def get_light(conn, ids: list[int]) -> list[dict]:
    cur = await conn.execute("SELECT meeting_id, status, title, title_source FROM meeting_postprocess "
                             "WHERE meeting_id = ANY(%s)", (ids,))
    return [r async for r in cur]


async def set_item_done(conn, meeting_id: int, item_id: str, done: bool) -> Optional[list]:
    """Tick or untick one action item. None when the meeting or the item does not exist."""
    row = await (await conn.execute("SELECT action_items FROM meeting_postprocess WHERE meeting_id = %s",
                                    (meeting_id,))).fetchone()
    if not row:
        return None
    items: list[dict[str, Any]] = list(row["action_items"] or [])
    hit = [i for i in items if i.get("id") == item_id]
    if not hit:
        return None
    hit[0]["done"] = bool(done)
    await conn.execute("UPDATE meeting_postprocess SET action_items = %s, updated_at = now() WHERE meeting_id = %s",
                       (Jsonb(items), meeting_id))
    return items


async def requeue(conn, meeting_id: int) -> bool:
    """Ask for a fresh run. Only a COMPLETED meeting can be queued; True when a row now waits to run."""
    cur = await conn.execute(
        """INSERT INTO meeting_postprocess AS p (meeting_id, user_id, status)
           SELECT id, user_id, 'pending' FROM meetings WHERE id = %s AND status = 'completed'
           ON CONFLICT (meeting_id) DO UPDATE
              SET status = 'pending', attempts = 0, next_attempt_at = NULL, locked_until = NULL,
                  message = NULL, updated_at = now()
            WHERE p.status IN ('done', 'failed', 'skipped', 'pending')
           RETURNING meeting_id""", (meeting_id,))
    return await cur.fetchone() is not None


# ── the detail view: the meeting, its timed lines, speaker names ──────────────────────────────────
async def meeting_core(conn, meeting_id: int) -> Optional[dict]:
    """What the timeline needs from the meeting row: owner, status, start (epoch seconds), its recordings."""
    return await (await conn.execute(
        """SELECT id, user_id, status, platform,
                  extract(epoch FROM start_time AT TIME ZONE 'utc')::float8 AS start_epoch,
                  extract(epoch FROM end_time AT TIME ZONE 'utc')::float8   AS end_epoch,
                  data->'recordings' AS recordings
             FROM meetings WHERE id = %s""", (meeting_id,))).fetchone()


async def timed_rows(conn, meeting_id: int) -> list[dict]:
    """Transcript rows with the name to show: {start_time, end_time, speaker (as stored), display, text, segment_id}."""
    cur = await conn.execute(
        """SELECT t.start_time, t.end_time, COALESCE(t.speaker, '') AS speaker,
                  COALESCE(a.display, NULLIF(t.speaker, ''), 'Speaker') AS display, t.text, t.segment_id
             FROM transcriptions t
             LEFT JOIN meeting_speaker_alias a ON a.meeting_id = t.meeting_id AND a.original = COALESCE(t.speaker, '')
            WHERE t.meeting_id = %s AND btrim(t.text) <> ''
            ORDER BY t.start_time, t.id""", (meeting_id,))
    return [r async for r in cur]


async def set_alias(conn, meeting_id: int, original: str, display: Optional[str]) -> bool:
    """Name a speaker; a blank or None display removes the alias (the original name comes back). False when
    the meeting has no speaker with that stored label, so a typo cannot create a dangling alias."""
    has = await (await conn.execute(
        "SELECT 1 FROM transcriptions WHERE meeting_id = %s AND COALESCE(speaker, '') = %s LIMIT 1",
        (meeting_id, original))).fetchone()
    if not has:
        return False
    if display is None or not display.strip():
        await conn.execute("DELETE FROM meeting_speaker_alias WHERE meeting_id = %s AND original = %s",
                           (meeting_id, original))
    else:
        await conn.execute(
            """INSERT INTO meeting_speaker_alias (meeting_id, original, display) VALUES (%s, %s, %s)
               ON CONFLICT (meeting_id, original) DO UPDATE SET display = EXCLUDED.display, updated_at = now()""",
            (meeting_id, original, display.strip()))
    return True


# ── the per-meeting chat ──────────────────────────────────────────────────────────────────────────
async def chat_history(conn, meeting_id: int, limit: int = 200) -> list[dict]:
    cur = await conn.execute(
        """SELECT id, role, content, created_at FROM (
               SELECT id, role, content, created_at FROM meeting_chat_message WHERE meeting_id = %s
                ORDER BY id DESC LIMIT %s) recent ORDER BY id""", (meeting_id, limit))
    return [r async for r in cur]


async def add_chat_pair(conn, meeting_id: int, user_id: int, question: str, answer: str, model: str) -> None:
    """Store a question and its COMPLETE answer together, so history never holds an unanswered question."""
    async with conn.transaction():
        await conn.execute("INSERT INTO meeting_chat_message (meeting_id, user_id, role, content) VALUES (%s, %s, 'user', %s)",
                           (meeting_id, user_id, question))
        await conn.execute("INSERT INTO meeting_chat_message (meeting_id, user_id, role, content, model) VALUES (%s, %s, 'assistant', %s, %s)",
                           (meeting_id, user_id, answer, model))
