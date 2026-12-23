# terminal/src/app/api/meeting-postprocess/[id] — one meeting's result

`GET` returns the stored result (or `{status:"none"}`); `POST` (owner only, `application/json`) retries it
or ticks an action item. See the [parent README](../README.md) for the access rule, configuration and the
shape of each call.
