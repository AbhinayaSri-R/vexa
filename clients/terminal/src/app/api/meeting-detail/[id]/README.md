# terminal/src/app/api/meeting-detail/[id] — one meeting's detail

| Call | Purpose |
|---|---|
| `GET` | the timed lines (speaker names as renamed), the speakers, and the recording to play with its time origin |
| `POST {action:"rename", original, display}` | a **display-only** speaker name; `display: null` or blank removes it. The stored transcript is never rewritten. |

Both are owner-only (404 otherwise); `POST` also requires `Content-Type: application/json`.

Times: a line's `t` is seconds from the audio's own start (the media file's `capture_started_at_ms`), so a line's
`t` is a position the player can seek to. The worker decides this once; the chat cites the same times.
