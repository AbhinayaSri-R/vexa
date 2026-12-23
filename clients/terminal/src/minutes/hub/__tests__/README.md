# terminal/src/minutes/hub/__tests__

| File | Pins |
|---|---|
| `detailModel.test.ts` | the detail view's pure rules: `mm:ss` formatting, which line is current at a playback time (gaps, overlaps), resolving a cited time to a real line, splitting chat text into clickable citations, whether a time can be sought |
| `useMeeting.test.tsx` | the detail and chat hooks against a faked `fetch` (including a chunked stream): owner-only 404, rename then re-read, streaming an answer and reconciling with the stored history, a failed question leaving no ghost |

Run in the terminal's test setup, e.g. `npx vitest run src/minutes/hub`.

`addMeeting.test.ts` — the Plan-for-later form's time conversion (a local time to an instant; empty or invalid is null).
