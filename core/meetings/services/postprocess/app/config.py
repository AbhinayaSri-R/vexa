"""Settings, all from the environment. Nothing here has a provider, a model or a key written into it."""
from __future__ import annotations

import os
from dataclasses import dataclass


def _f(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, "") or default)
    except ValueError:
        return default


@dataclass(frozen=True)
class Settings:
    db_host: str
    db_port: int
    db_name: str
    db_user: str
    db_password: str
    api_token: str                 # what the terminal presents; empty = the API refuses everything
    llm_base_url: str
    llm_api_key: str
    llm_model: str
    poll_s: float                  # how often the worker looks for meetings to process
    settle_s: float                # a meeting must have ended this long ago (late transcript rows settle)
    lease_s: float                 # how long a claimed row is held before another worker may retake it
    max_attempts: int
    backoff_s: float               # first retry delay; doubles each attempt
    min_lines: int                 # fewer transcript lines than this is skipped, not summarised
    max_transcript_chars: int
    llm_timeout_s: float

    @property
    def dsn(self) -> str:
        return (f"host={self.db_host} port={self.db_port} dbname={self.db_name} "
                f"user={self.db_user} password={self.db_password}")

    @property
    def llm_ready(self) -> bool:
        return bool(self.llm_base_url and self.llm_api_key and self.llm_model)


def load() -> Settings:
    return Settings(
        db_host=os.getenv("DB_HOST", "postgres"),
        db_port=int(os.getenv("DB_PORT", "5432")),
        db_name=os.getenv("DB_NAME", "vexa"),
        db_user=os.getenv("DB_USER", "postgres"),
        db_password=os.getenv("DB_PASSWORD", ""),
        api_token=os.getenv("POSTPROCESS_TOKEN", ""),
        llm_base_url=(os.getenv("SUMMARY_LLM_BASE_URL") or os.getenv("VEXA_LLM_BASE_URL") or "").rstrip("/"),
        llm_api_key=os.getenv("SUMMARY_LLM_API_KEY") or os.getenv("VEXA_LLM_API_KEY") or "",
        llm_model=os.getenv("SUMMARY_LLM_MODEL") or os.getenv("VEXA_LLM_MODEL") or "",
        poll_s=_f("POSTPROCESS_POLL_S", 20),
        settle_s=_f("POSTPROCESS_SETTLE_S", 90),
        lease_s=_f("POSTPROCESS_LEASE_S", 300),
        max_attempts=int(_f("POSTPROCESS_MAX_ATTEMPTS", 4)),
        backoff_s=_f("POSTPROCESS_BACKOFF_S", 60),
        min_lines=int(_f("POSTPROCESS_MIN_LINES", 3)),
        max_transcript_chars=int(_f("POSTPROCESS_MAX_TRANSCRIPT_CHARS", 120000)),
        llm_timeout_s=_f("POSTPROCESS_LLM_TIMEOUT_S", 120),
    )
