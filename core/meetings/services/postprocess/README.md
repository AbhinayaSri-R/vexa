# postprocess — what a meeting leaves behind, and what you do with it (Python)

## Purpose

Everything the Meetings hub needs from a finished meeting that the core services do not store:

1. **The automatic result.** When a meeting is `completed`: a title, a summary, key points, action items (a
   checklist), decisions and a follow-up suggestion, made once and idempotently. It reads the transcript and
   never writes it. It does not depend on Vexa's own `post_meeting` flow.
2. **The detail view's data.** The transcript as timed lines, the speakers, and the recording to play, with
   where its time zero is. Speaker names can be changed, display-only.
3. **The per-meeting chat.** Questions answered only from that meeting's transcript and notes, with the history
   kept in the database.

## How the automatic result works

A loop polls Postgres for completed meetings that need a result (none yet, a retry that is due, an expired
lease, a transcript whose row count changed, or speaker names that changed since the result was made). A row is
claimed with one atomic `INSERT ... ON CONFLICT ... WHERE`, so two workers never take the same meeting and a
finished one is not retaken. A meeting must have ended `POSTPROCESS_SETTLE_S` ago, so late transcript rows have
arrived.

| Outcome | When |
|---|---|
| `skipped` | fewer than `POSTPROCESS_MIN_LINES` (default 3) transcript lines; `message` says how many |
| `done` | the model's reply passed validation |
| `failed` | the model errored or twice broke the format; retried with doubling back-off up to `POSTPROCESS_MAX_ATTEMPTS`, then waits for a manual retry |
| `pending` / `processing` | queued / claimed (a lease, so a crashed worker's row is retaken) |

[`app/contract.py`](app/contract.py) holds the exact JSON the model must return and the checks on it: structure is
strict (exact keys and types; one retry with the exact error shown back), and content is verified against the
transcript. An owner not named in it is dropped, a due phrase or timeframe not in the speakers' own words is
dropped, and an action item or decision without a verbatim quote is dropped.

## Time: one definition, used by the page and the chat

A line's `t` is its start minus the audio's own start, the media file's `capture_started_at_ms`
([`app/timeline.py`](app/timeline.py)). This was calibrated against the real audio of a recorded meeting: the
overlap between the audio's own speech activity and the stored segments peaked at a shift of +0.25 s (the
measurement's resolution), and every stored segment start fell inside a real speech burst. A recording without
that field (an older one) falls back to the meeting's start and is marked inexact. The detail view and the chat
prompt both read lines from `build_lines`, so a time the chat cites is a time the page can seek to.

## Speaker names (display only)

`meeting_speaker_alias` maps the transcript's own label to a name to show, per meeting. Stored transcript rows are
never rewritten; every reader maps the label when it reads: the detail view, the worker's summary, and the chat.
A rename changes the names fingerprint (`meeting_postprocess.names_hash`), so the worker sees the result is stale
and makes it again with the new names. Deleting the alias restores the original name.

## The chat

`POST /chat/{id}` answers one question as a text stream. The model sees the transcript (each line starting with its
time, like `[04:12]`) and the stored notes, told to answer only from them, to cite the times of the lines it relies
on, and to say "I can't find that in this meeting's transcript." when the answer is not there
([`app/chatprompt.py`](app/chatprompt.py)). The question and the COMPLETE answer are stored together in
`meeting_chat_message`; an answer cut short is not stored. The log records only counts: how many times the
answer cited, and how many of those point at a real line.

## Tables ([`schema.sql`](schema.sql), additive, run on every start)

| Table | Holds |
|---|---|
| `meeting_postprocess` | the automatic result, one row per meeting, plus `names_hash` |
| `meeting_speaker_alias` | `(meeting_id, original) -> display`, display-only |
| `meeting_chat_message` | the per-meeting chat, in order |

All reference `meetings(id)` and go when the meeting goes. admin-api's additive schema sync leaves them alone.

## API (not published to the host; `Authorization: Bearer $POSTPROCESS_TOKEN`)

| Route | Purpose |
|---|---|
| `GET /postprocess?ids=1,2` | status and title for several meetings |
| `GET /postprocess/{id}` | the full result, 404 if none yet |
| `POST /postprocess/{id}/retry` | queue a fresh run of a completed meeting |
| `PATCH /postprocess/{id}/action-items/{item}` | `{done: bool}`: tick or untick, saved |
| `GET /detail/{id}` | timed lines (names as renamed), speakers, the recording and the time origin |
| `PUT /speakers/{id}` | `{original, display}`: a display-only name; null or blank removes it |
| `GET /chat/{id}` | the stored conversation |
| `POST /chat/{id}` | `{question, kind}`: a streamed answer |
| `GET /health` | liveness; no token |

The service does not decide who may see a meeting. The Terminal checks that against the gateway, with the
signed-in person's key, before it calls here: results are readable by anyone who can read the meeting; the
detail view, renames and the chat are **owner only** (anyone else gets a plain 404).

## Configuration (environment)

`DB_HOST DB_PORT DB_NAME DB_USER DB_PASSWORD` · `POSTPROCESS_TOKEN` · the model: `SUMMARY_LLM_BASE_URL`,
`SUMMARY_LLM_API_KEY`, `SUMMARY_LLM_MODEL` (falling back to `VEXA_LLM_*`; no model configured means rows wait,
and nothing is hardcoded) · tuning: `POSTPROCESS_POLL_S` `_SETTLE_S` `_LEASE_S` `_MAX_ATTEMPTS` `_BACKOFF_S`
`_MIN_LINES` `_MAX_TRANSCRIPT_CHARS` `_LLM_TIMEOUT_S`. This service is the only place the model key lives: the
Terminal holds none.

## What it logs

Meeting ids, statuses, counts and timings. Never transcript text, a summary, a question, an answer, a model
reply or an exception's message (only its class), and never a key.

## Tests

`python -m unittest discover -s tests -v` from this folder. The contract, timeline and prompt tests need only the
standard library; `test_worker.py` needs the service's dependencies (the image has them).
