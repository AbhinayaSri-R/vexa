# deploy/sarvam-stt-proxy — an OpenAI-style speech-to-text front for Sarvam

Vexa's bot posts audio to `TRANSCRIPTION_SERVICE_URL` + `/v1/audio/transcriptions` (multipart, Bearer
token) and reads a Whisper-style `verbose_json`. Sarvam's API takes a different request and answers in a
different shape; this service translates both ways. Nothing in Vexa names Sarvam.

## Run

```bash
export SARVAM_API_KEY=...        # the upstream key
export PROXY_TOKEN=$(openssl rand -hex 32)   # what the bot presents as TRANSCRIPTION_SERVICE_TOKEN
docker compose up -d --build
```

Point `TRANSCRIPTION_SERVICE_URL` at `http://host.docker.internal:8090`.

## Audio-seconds counter

STT is billed on the audio SENT, so every request's length is read from its FLAC or WAV header (no
decoding) and counted before the upstream call.

- Log line per request: `[usage] audio_s=… session-N: R req, S s | total T s`.
- `GET /usage` (same Bearer token) returns the total and per-session figures.
- The bot sends no meeting id, so requests are grouped into SESSIONS: a run with no idle gap longer than
  `USAGE_SESSION_GAP_S` (default 300). A client that sends `X-Meeting-Id` is grouped under that id.
- Counters are in memory; each request is also appended to `/data/usage.jsonl` (volume `sarvam-usage`).
  The file is a record, not reloaded on restart.

## Limits to know

- Sarvam's real-time REST endpoint is meant for clips under about 30 s; the bot's windows are capped at 30 s.
- Segments come from Sarvam's phrase-level timestamps, not words. No confidence fields are returned.
