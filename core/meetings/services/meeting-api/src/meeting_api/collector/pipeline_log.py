"""One-line pipeline stage logs: ``[PIPELINE] stage=<stage> src=backend id=<id> k=v ...``.

Follows one utterance through the backend (redis_read -> redis_write -> transcript). Hot paths are
throttled (the first few events per key, then every Nth) so a live meeting does not flood the log.
Text is never logged beyond its length and a short preview.
"""
from __future__ import annotations

import logging
import time
from typing import Any

_log = logging.getLogger("meeting_api.pipeline")
_counts: dict[str, int] = {}
_FIRST = 3
_EVERY = 20


def preview(text: Any, n: int = 40) -> str:
    s = (text or "") if isinstance(text, str) else ""
    s = " ".join(s.split())
    return repr(s[:n] + ("…" if len(s) > n else ""))


def lag_ms(entry_id: Any) -> int | None:
    """Redis stream entry id ``<ms>-<seq>`` -> ms since it was added."""
    try:
        eid = entry_id.decode() if isinstance(entry_id, bytes) else str(entry_id)
        return max(0, int(time.time() * 1000) - int(eid.split("-", 1)[0]))
    except (ValueError, TypeError, AttributeError):
        return None


def throttled(key: str) -> bool:
    """True when this event for ``key`` should be logged (first few, then every Nth)."""
    n = _counts.get(key, 0) + 1
    _counts[key] = n
    if len(_counts) > 5000:  # bound memory across many meetings
        _counts.clear()
    return n <= _FIRST or n % _EVERY == 0


def pipeline_log(stage: str, id: Any = None, **kv: Any) -> None:
    try:
        parts = [f"[PIPELINE] stage={stage} src=backend id={id if id is not None else '-'}"]
        parts += [f"{k}={v}" for k, v in kv.items() if v is not None]
        _log.info(" ".join(parts))
    except Exception:  # noqa: BLE001 — logging must never affect the pipeline
        pass
