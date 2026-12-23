# deploy/groq-stt-proxy — an OpenAI-style speech-to-text front for Groq

Vexa's bot posts audio to `TRANSCRIPTION_SERVICE_URL` + `/v1/audio/transcriptions` (multipart, Bearer
token) and reads a Whisper-style `verbose_json`. Groq's hosted Whisper speaks that dialect but is strict
about it; this service sits between them. Nothing in Vexa names Groq.

What it translates:

| Vexa client sends / expects | Groq needs / returns | Done here |
|---|---|---|
| `timestamp_granularities=word` | `timestamp_granularities[]` (else `400 unknown_param`) | rewritten to `word` + `segment` arrays |
| `max_speech_duration_s`, `min_silence_duration_ms` | not Groq fields | dropped |
| `model=whisper-1` / any other id | `whisper-large-v3` or `whisper-large-v3-turbo` | mapped to `GROQ_STT_MODEL` |
| `language=hi-IN`, `auto`, `or` | a Whisper ISO-639-1 code; unsupported code = `400` | normalised; a refused code retries with auto-detect |
| `prompt` up to 800+ chars | max 896 chars | the most recent 880 chars kept |
| `language: "en"` in the reply | `language: "English"` (a name) | mapped back to the code |
| word timings inside each segment | a top-level `words` list | attached to the segment they fall in |

Groq's status and `Retry-After` pass straight through, so the bot's own back-off handles a 429.

## Run

```bash
cp .env.example .env     # then set GROQ_API_KEY and PROXY_TOKEN
docker compose up -d --build
```

`PROXY_TOKEN` is what the stack presents as `TRANSCRIPTION_SERVICE_TOKEN`. Point
`TRANSCRIPTION_SERVICE_URL` at `http://host.docker.internal:8090` and set `TRANSCRIPTION_MODEL`
to `whisper-large-v3-turbo` (or `whisper-large-v3`).

## Audio-seconds counter

Groq bills on the audio sent (minimum 10 s per request), so every request's length is read from its
FLAC or WAV header and counted before the upstream call. `GET /usage` (same Bearer token) returns the
total and per-session figures; each request is also appended to `/data/usage.jsonl`.

## Limits to know

- Whisper is weaker than Sarvam on Indian languages. Hindi, Tamil, Telugu, Kannada, Malayalam, Marathi,
  Bengali, Gujarati and Punjabi are supported; Odia is not (it is auto-detected instead).
- Groq's file limit is 25 MB (free tier) / 100 MB (dev tier); the bot's windows are far below it.
- Speech synthesis is not handled here: the bot's TTS call (`tts-1`, raw `pcm`) is not Groq's API.
