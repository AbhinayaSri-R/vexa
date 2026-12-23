"""OpenAI-compatible /v1/audio/transcriptions facade over Groq's hosted Whisper.

Vexa's bot (and the terminal's dictation route) POST multipart (file, model, response_format, language,
timestamp_granularities, prompt, ...) with `Authorization: Bearer <TRANSCRIPTION_SERVICE_TOKEN>` and
expect a Whisper-style verbose_json reply. Groq is OpenAI-compatible but strict, so it refuses what
the clients send as-is:

  * `timestamp_granularities` must be the array form `timestamp_granularities[]` (else 400 unknown_param)
  * the faster-whisper-only fields the bot may add (`max_speech_duration_s`, ...) are not Groq fields
  * `language` must be one of Whisper's ISO-639-1 codes (a code Whisper lacks, e.g. Odia, is a 400)
  * `prompt` is capped at 896 characters
  * the reply names the language ("English"), where the clients read a code ("en"), and puts word
    timings in a top-level `words` list, where the bot reads them from each segment

This service translates both directions and passes status + Retry-After through, so the bot's own
retry / back-off classifies Groq's 429s and 5xxs correctly.

Env:
  GROQ_API_KEY    the upstream key (required)
  GROQ_STT_MODEL  default whisper-large-v3-turbo (used unless the request names a Groq whisper model)
  GROQ_STT_URL    default https://api.groq.com/openai/v1/audio/transcriptions
  PROXY_TOKEN     if set, callers must send exactly this Bearer token (recommended)
"""
import hmac
import os
import re
import time
from typing import Optional

import httpx
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import JSONResponse

from usage import UsageMeter, audio_seconds

GROQ_URL = os.getenv("GROQ_STT_URL", "https://api.groq.com/openai/v1/audio/transcriptions")
DEFAULT_MODEL = os.getenv("GROQ_STT_MODEL", "whisper-large-v3-turbo")
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "")
PROXY_TOKEN = os.getenv("PROXY_TOKEN", "")

GROQ_MODELS = {"whisper-large-v3", "whisper-large-v3-turbo"}
PROMPT_MAX_CHARS = 880  # Groq refuses more than 896

# Whisper's own language names (what Groq reports) -> the ISO-639-1 codes the clients read.
NAME_TO_CODE = {
    "english": "en", "chinese": "zh", "german": "de", "spanish": "es", "russian": "ru", "korean": "ko",
    "french": "fr", "japanese": "ja", "portuguese": "pt", "turkish": "tr", "polish": "pl", "catalan": "ca",
    "dutch": "nl", "arabic": "ar", "swedish": "sv", "italian": "it", "indonesian": "id", "hindi": "hi",
    "finnish": "fi", "vietnamese": "vi", "hebrew": "he", "ukrainian": "uk", "greek": "el", "malay": "ms",
    "czech": "cs", "romanian": "ro", "danish": "da", "hungarian": "hu", "tamil": "ta", "norwegian": "no",
    "thai": "th", "urdu": "ur", "croatian": "hr", "bulgarian": "bg", "lithuanian": "lt", "latin": "la",
    "maori": "mi", "malayalam": "ml", "welsh": "cy", "slovak": "sk", "telugu": "te", "persian": "fa",
    "latvian": "lv", "bengali": "bn", "serbian": "sr", "azerbaijani": "az", "slovenian": "sl",
    "kannada": "kn", "estonian": "et", "macedonian": "mk", "breton": "br", "basque": "eu",
    "icelandic": "is", "armenian": "hy", "nepali": "ne", "mongolian": "mn", "bosnian": "bs",
    "kazakh": "kk", "albanian": "sq", "swahili": "sw", "galician": "gl", "marathi": "mr",
    "punjabi": "pa", "sinhala": "si", "khmer": "km", "shona": "sn", "yoruba": "yo", "somali": "so",
    "afrikaans": "af", "occitan": "oc", "georgian": "ka", "belarusian": "be", "tajik": "tg",
    "sindhi": "sd", "gujarati": "gu", "amharic": "am", "yiddish": "yi", "lao": "lo", "uzbek": "uz",
    "faroese": "fo", "haitian creole": "ht", "pashto": "ps", "turkmen": "tk", "nynorsk": "nn",
    "maltese": "mt", "sanskrit": "sa", "luxembourgish": "lb", "myanmar": "my", "tibetan": "bo",
    "tagalog": "tl", "malagasy": "mg", "assamese": "as", "tatar": "tt", "hawaiian": "haw",
    "lingala": "ln", "hausa": "ha", "bashkir": "ba", "javanese": "jw", "sundanese": "su",
    "cantonese": "yue",
}

app = FastAPI(title="groq-stt-proxy")
meter = UsageMeter()


def whisper_language(lang: Optional[str]) -> Optional[str]:
    """The clients' language -> a code to send Groq, or None to let Whisper detect it.
    Accepts `hi`, `hi-IN`, `HI`; refuses `auto`/`unknown`/anything that is not a 2-3 letter code."""
    if not lang:
        return None
    code = lang.strip().split("-")[0].split("_")[0].lower()
    if code in ("auto", "unknown", "und", "") or not re.fullmatch(r"[a-z]{2,3}", code):
        return None
    return code


def language_code(reported: Optional[str], asked: Optional[str]) -> str:
    """The code to hand back. Groq reports a language NAME; a request that named a language wins."""
    asked_code = whisper_language(asked)
    if asked_code:
        return asked_code
    name = (reported or "").strip().lower()
    if re.fullmatch(r"[a-z]{2,3}", name):
        return name
    return NAME_TO_CODE.get(name, name or "unknown")


def attach_words(segments: list, words: list) -> list:
    """Put each word of Groq's top-level `words` list on the segment it falls in, as the bot reads them."""
    out = [{**s, "words": []} for s in segments]
    if not out:
        return out
    for w in words or []:
        ws = w.get("start") or 0.0
        target = next((s for s in out if (s.get("start") or 0.0) - 0.05 <= ws < (s.get("end") or 0.0) + 0.05), None)
        if target is None:  # a word between segments: the nearest segment start
            target = min(out, key=lambda s: abs((s.get("start") or 0.0) - ws))
        target["words"].append({"word": w.get("word", ""), "start": w.get("start"), "end": w.get("end")})
    return out


def tail_prompt(prompt: Optional[str]) -> Optional[str]:
    """The most recent context that fits Groq's cap (the end of a prompt is what steers the next window)."""
    if not prompt:
        return None
    return prompt[-PROMPT_MAX_CHARS:]


def _check_caller(authorization: Optional[str]) -> str:
    bearer = (authorization or "").removeprefix("Bearer ").strip()
    if PROXY_TOKEN and not hmac.compare_digest(bearer, PROXY_TOKEN):
        raise HTTPException(401, "invalid token")
    key = GROQ_API_KEY or (bearer if not PROXY_TOKEN else "")
    if not key:
        raise HTTPException(500, "no Groq key: set GROQ_API_KEY")
    return key


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/usage")
def usage(authorization: Optional[str] = Header(None)):
    """Audio seconds sent so far: total, and per session (or per X-Meeting-Id). Same token as transcription."""
    bearer = (authorization or "").removeprefix("Bearer ").strip()
    if not PROXY_TOKEN or not hmac.compare_digest(bearer, PROXY_TOKEN):
        raise HTTPException(401, "invalid token")
    return meter.summary()


@app.post("/v1/audio/transcriptions")
async def transcribe(
    file: UploadFile = File(...),
    model: str = Form(""),
    language: Optional[str] = Form(None),
    prompt: Optional[str] = Form(None),
    response_format: str = Form("verbose_json"),
    authorization: Optional[str] = Header(None),
    x_meeting_id: Optional[str] = Header(None),
):
    # Fields the clients add that Groq does not take (timestamp_granularities, max_speech_duration_s,
    # min_silence_duration_ms, ...) are simply not declared above, so FastAPI drops them.
    key = _check_caller(authorization)
    audio = await file.read()
    # Cost is billed on audio SENT, so count it before the upstream call, whatever its outcome.
    sec = audio_seconds(audio)
    acct = meter.record(sec, x_meeting_id)
    print(
        f"[usage] audio_s={'unknown' if sec is None else round(sec, 2)} {acct['key']}: "
        f"{acct['requests']} req, {round(acct['audio_seconds'], 1)} s | total {round(meter.total_seconds, 1)} s",
        flush=True,
    )
    groq_model = model if model in GROQ_MODELS else DEFAULT_MODEL
    lang = whisper_language(language)
    ctx = tail_prompt(prompt)
    t0 = time.monotonic()

    r = None
    async with httpx.AsyncClient(timeout=60) as client:
        # At most three tries: a rejected `language` or `prompt` is dropped (Whisper then detects the
        # language / runs without context) rather than failing the whole window.
        for _ in range(3):
            data = {"model": groq_model, "response_format": "verbose_json"}
            if lang:
                data["language"] = lang
            if ctx:
                data["prompt"] = ctx
            r = await client.post(
                GROQ_URL,
                headers={"Authorization": f"Bearer {key}"},
                files={"file": (file.filename or "audio.wav", audio, file.content_type or "audio/wav")},
                data={**data, "timestamp_granularities[]": ["word", "segment"]},
            )
            if r.status_code != 400:
                break
            err = r.text.lower()
            if lang and "language" in err:
                print(f"[groq] language {lang!r} refused — retrying with auto-detect", flush=True)
                lang = None
            elif ctx and "prompt" in err:
                print("[groq] prompt refused — retrying without it", flush=True)
                ctx = None
            else:
                break

    print(
        f"[PIPELINE] stage=stt_response src=backend id={x_meeting_id or '-'} status={r.status_code} "
        f"in_bytes={len(audio)} ms={int((time.monotonic() - t0) * 1000)}",
        flush=True,
    )
    if r.status_code != 200:
        # Pass status + Retry-After through so the bot's retry/back-off classifies it correctly.
        headers = {k: v for k, v in r.headers.items() if k.lower() == "retry-after"}
        return JSONResponse({"error": r.text[:500]}, status_code=r.status_code, headers=headers)

    d = r.json()
    text = (d.get("text") or "").strip()
    segments = attach_words(d.get("segments") or [], d.get("words") or [])
    if not segments and text:
        segments = [{"start": 0.0, "end": float(d.get("duration") or 0.0), "text": text, "words": []}]
    # `lang` is what Groq finally ran with: None after a refused code fell back to auto-detect, in which
    # case the detected language is the honest answer, not the code that was asked for.
    lang_out = language_code(d.get("language"), lang)
    print(
        f"[groq] model={groq_model} in_bytes={len(audio)} asked_lang={language} -> lang={lang_out} "
        f"text_len={len(text)} segs={len(segments)} words={len(d.get('words') or [])}",
        flush=True,
    )
    if response_format == "json":
        return {"text": text}
    return {
        "text": text,
        "language": lang_out,
        "language_probability": 0,
        "duration": d.get("duration") or 0,
        "segments": segments,
    }
