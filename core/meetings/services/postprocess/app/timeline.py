"""One meeting's timeline: which recording plays, where t = 0 is, and the transcript as timed lines.

The origin rule was calibrated against the real audio of a recorded meeting (see the Phase 4 notes): the audio's
t = 0 is the media file's `capture_started_at_ms`, so a segment's audio time is its start minus that. Measured on
the real recording, the overlap between the audio's own speech activity and the stored segments peaked at a shift
of +0.25 s (the measurement's resolution), and every stored start fell inside a real speech burst.

The detail view and the chat prompt both read lines from `build_lines`, so a time the chat cites is a time the
page can seek to. Pure: no database, no clock. Standard library only.
"""
from __future__ import annotations

import math
from typing import Any, Optional


def fmt_ts(seconds: float) -> str:
    """`mm:ss`, or `h:mm:ss` from an hour on. The chat is told to cite exactly this form."""
    s = max(0, int(seconds))
    h, m, sec = s // 3600, (s // 60) % 60, s % 60
    return f"{h}:{m:02d}:{sec:02d}" if h else f"{m:02d}:{sec:02d}"


def _num(v: Any) -> Optional[float]:
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) else None


def pick_audio(recordings: Any, meeting_start_epoch: Optional[float],
               first_line_epoch: Optional[float]) -> tuple[Optional[dict], Optional[float], str]:
    """(audio, origin_epoch_seconds, origin_source).

    `audio` is the first completed recording's finished audio file, or None when the meeting has none. The
    origin is the file's `capture_started_at_ms`; without it (an older recording) the meeting's own start,
    marked inexact; without a recording at all, the meeting's start, else the first line."""
    audio: Optional[dict] = None
    cap: Optional[float] = None
    for rec in recordings if isinstance(recordings, list) else []:
        if not isinstance(rec, dict) or rec.get("status") != "completed":
            continue
        for f in rec.get("media_files") or []:
            dur = _num(f.get("duration_seconds"))
            if isinstance(f, dict) and f.get("type") == "audio" and f.get("is_final") and dur and dur > 0:
                cap_ms = _num(f.get("capture_started_at_ms"))
                cap = cap_ms / 1000 if cap_ms else None
                audio = {"recording_id": rec.get("id"), "media_file_id": f.get("id"), "format": f.get("format"),
                         "duration_s": dur, "origin_exact": cap is not None}
                break
        if audio:
            break
    if audio and cap is not None:
        return audio, cap, "capture_started_at_ms"
    if meeting_start_epoch is not None:
        return audio, meeting_start_epoch, "meeting_start_time"
    return audio, first_line_epoch, "first_line"


def build_lines(rows: list[dict], origin_epoch: Optional[float]) -> list[dict]:
    """The transcript as timed lines in time order. A row is {start_time, end_time, speaker, display, text,
    segment_id}; `speaker` is the stored label, `display` the name to show (the alias, else the label)."""
    base = origin_epoch if origin_epoch is not None else (rows[0]["start_time"] if rows else 0.0)
    out = []
    for r in rows:
        text = (r.get("text") or "").strip()
        if not text:
            continue
        start = max(0.0, float(r["start_time"]) - base)
        end = max(start, float(r.get("end_time") or r["start_time"]) - base)
        out.append({"i": len(out), "t": round(start, 2), "end": round(end, 2),
                    "speaker": r.get("display") or r.get("speaker") or "Speaker",
                    "original": r.get("speaker") or "", "text": text, "segment_id": r.get("segment_id")})
    return out


def speakers_of(lines: list[dict]) -> list[dict]:
    """Each distinct speaker, most lines first: the stored label, the name shown, how many lines."""
    seen: dict[str, dict] = {}
    for ln in lines:
        s = seen.setdefault(ln["original"], {"original": ln["original"], "display": ln["speaker"], "lines": 0})
        s["lines"] += 1
    return sorted(seen.values(), key=lambda s: (-s["lines"], s["original"]))
