# terminal/src/app/api/meeting-postprocess — the post-meeting result

Proxies the post-meeting worker ([`core/meetings/services/postprocess`](../../../../../../core/meetings/services/postprocess/README.md))
for the browser. The worker knows no people, so **every route first asks the gateway, with the signed-in
person's own key, whether they may read the meeting** (`access.ts`); only then does it call the worker.

| Route | Purpose |
|---|---|
| `GET /api/meeting-postprocess?ids=1,2` | status and title per meeting, for the Recorded lists. Meetings the person cannot read are absent. |
| `GET /api/meeting-postprocess/{id}` | the stored result, or `{ status: "none" }` when not queued yet |
| `POST /api/meeting-postprocess/{id}` | owner only, JSON only: `{action:"retry"}` or `{action:"tick", item, done}` |

## Configuration (terminal environment)

`POSTPROCESS_URL` (the worker, on the compose network) and `POSTPROCESS_TOKEN` (shared with it). Without
them the list answers empty and the single-meeting route answers 503 with the reason.

## Notes

- Ownership: the meeting's `user_id` from `GET /meetings/{id}` compared with `GET /auth/me`. A person with
  read access to a shared meeting can see its result but not tick items or retry.
- The list reads one page (100) of the person's own meetings, then checks any id not on it one by one (at
  most 20), so an older meeting still resolves.
