# terminal/src/app/api/meeting-copilot/[id] — ask one meeting

A thin, owner-only proxy to the post-meeting worker's chat
([`core/meetings/services/postprocess`](../../../../../../../core/meetings/services/postprocess/README.md)).
It holds **no model key and builds no prompt**: the worker holds the transcript, the speaker names, the
notes and the history, and does both.

| Call | Purpose |
|---|---|
| `GET` | the stored history, `{ messages: [{ id, role, content, created_at }] }`, oldest first |
| `POST { question, kind }` | `question` 1-2000 characters; `kind` general · engineering · design · planning · sales. A plain-text stream. |

## What the worker does with a question

- Gives the model only the transcript (every line starting with its time, like `[04:12]`, the same time
  the page can seek to, and speaker names as renamed) and the stored notes.
- Tells it to answer only from those, to cite the times of the lines it relies on, and to say
  "I can't find that in this meeting's transcript." when the answer is not there.
- Stores the question and the COMPLETE answer together; an answer cut short is not stored.

Errors are JSON `{ error, detail }`: `bad_id` 422 · `bad_request` 422/415 · `not_configured` 503 · `not_found` 404
(not yours, or no such meeting) · `unavailable` 422/503 (no transcript, no model) · `worker_error` 502.
