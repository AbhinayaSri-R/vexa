# terminal/src/app/api/meeting-copilot — the per-meeting Copilot

`GET` returns this meeting's stored chat history; `POST {question, kind}` answers from that meeting's
transcript and notes only, as a plain-text stream. See [`[id]/`](%5Bid%5D/README.md).

**Owner only**: anyone else, a person the meeting is merely shared with included, gets the same 404 as for a
meeting that does not exist. The Meetings hub page (`src/minutes/hub`) is its only caller. It is not part of
the agent domain: it calls no agent-api endpoint and starts no worker container.
