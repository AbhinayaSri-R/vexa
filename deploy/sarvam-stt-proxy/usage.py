"""Audio-seconds accounting for the STT proxy: how much audio each request sent, and per session.

STT is billed on the audio submitted, so the number that matters for cost is the sum of the seconds
the bot sends, not the length of the meeting. The duration is read from the FLAC or WAV header the bot
uploads (no decoding). The bot sends no meeting id, so requests are grouped into SESSIONS: a run of
requests with no idle gap longer than USAGE_SESSION_GAP_S (default 300 s). A client that does send an
`X-Meeting-Id` header is grouped under that id instead.
"""
import json
import os
import threading
import time
from typing import Optional

SESSION_GAP_S = float(os.getenv("USAGE_SESSION_GAP_S", "300"))
USAGE_FILE = os.getenv("USAGE_FILE", "/data/usage.jsonl")


def audio_seconds(data: bytes) -> Optional[float]:
    """Length in seconds of a FLAC or WAV upload, or None when the header does not say."""
    try:
        if data[:4] == b"fLaC":                                   # FLAC: the first metadata block is STREAMINFO
            if data[4] & 0x7F != 0:
                return None
            info = data[8:8 + 34]
            packed = int.from_bytes(info[10:18], "big")           # 20-bit rate, 3 ch, 5 bps, 36-bit total samples
            rate, total = packed >> 44, packed & ((1 << 36) - 1)
            return total / rate if rate and total else None       # total 0 = the encoder did not know it
        if data[:4] == b"RIFF" and data[8:12] == b"WAVE":
            pos, byte_rate = 12, 0
            while pos + 8 <= len(data):
                cid, size = data[pos:pos + 4], int.from_bytes(data[pos + 4:pos + 8], "little")
                body = pos + 8
                if cid == b"fmt ":
                    byte_rate = int.from_bytes(data[body + 8:body + 12], "little")
                elif cid == b"data":
                    if size in (0, 0xFFFFFFFF) or body + size > len(data):
                        size = len(data) - body                    # a streamed or truncated file: use what is there
                    return size / byte_rate if byte_rate else None
                pos = body + size + (size & 1)
    except Exception:  # a malformed header must never break transcription
        return None
    return None


class UsageMeter:
    def __init__(self, gap_s: float = SESSION_GAP_S, path: Optional[str] = USAGE_FILE):
        self.gap_s, self.path = gap_s, path
        self._lock = threading.Lock()
        self._sessions: dict = {}
        self._n = 0
        self._current: Optional[str] = None
        self._last_at = 0.0
        self.total_seconds = 0.0
        self.total_requests = 0
        self.unknown_requests = 0

    def record(self, seconds: Optional[float], meeting_id: Optional[str] = None, now: Optional[float] = None) -> dict:
        now = time.time() if now is None else now
        with self._lock:
            if meeting_id:
                key = f"meeting-{meeting_id}"
            else:
                if self._current is None or now - self._last_at > self.gap_s:
                    self._n += 1
                    self._current = f"session-{self._n}"
                key = self._current
            self._last_at = now
            s = self._sessions.setdefault(key, {"key": key, "requests": 0, "audio_seconds": 0.0, "first": now, "last": now})
            s["requests"] += 1
            s["last"] = now
            self.total_requests += 1
            if seconds is None:
                self.unknown_requests += 1
            else:
                s["audio_seconds"] += seconds
                self.total_seconds += seconds
            row = {"ts": round(now, 1), "key": key, "seconds": None if seconds is None else round(seconds, 2)}
        self._append(row)
        return {"key": key, **{k: s[k] for k in ("requests", "audio_seconds")}}

    def _append(self, row: dict) -> None:
        if not self.path:
            return
        try:
            with open(self.path, "a", encoding="utf-8") as f:
                f.write(json.dumps(row) + "\n")
        except OSError:
            pass  # no writable volume: the in-memory counters still work

    def summary(self) -> dict:
        with self._lock:
            sessions = []
            for s in self._sessions.values():
                span = max(0.0, s["last"] - s["first"])
                sessions.append({
                    "key": s["key"], "requests": s["requests"], "audio_seconds": round(s["audio_seconds"], 1),
                    "first": round(s["first"]), "last": round(s["last"]), "span_seconds": round(span),
                })
            return {
                "total_audio_seconds": round(self.total_seconds, 1),
                "total_audio_minutes": round(self.total_seconds / 60, 2),
                "requests": self.total_requests,
                "requests_with_unknown_length": self.unknown_requests,
                "session_gap_seconds": self.gap_s,
                "sessions": sessions,
            }
