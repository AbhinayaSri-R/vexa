# terminal/src/minutes/hub — the Meetings hub

A page of meetings. Click one and its **detail view** opens in the centre; on the right sits the **chat** that
belongs to the selected meeting.

| File | Role |
|---|---|
| `MeetingsHub.tsx` | the page: nav · feed or detail · chat. Reads `useLiveMeetings` for the feed. `?meeting=ID` opens a meeting directly. |
| `MeetingDetail.tsx` | the detail view: the player, then Summary · Key points · Action items · Outcomes · Follow-up · Transcript |
| `AddMeeting.tsx` | the one place to add a meeting: "+ Add" with Join now (paste a link, send the bot, pick the language), Plan for later (title, time, optional link) and Import |
| `AudioBar.tsx` | the Terminal's own `RecordingPlayer` with the speed control (0.75x to 2x); no recording means a message, not a broken player |
| `TranscriptView.tsx` | timed lines; the current line is highlighted and followed; a click seeks the audio |
| `SpeakerList.tsx` | the speakers, with a display-only rename |
| `MeetingChat.tsx` | the per-meeting chat; a cited `[mm:ss]` is a link only if it resolves to a real line |
| `PostprocessCard.tsx` | the compact stored result; also exports the checklist row and the status messages the tabs reuse |
| `useMeeting.ts` | the detail and chat hooks (they re-read after a change; the server's copy is the truth) |
| `detailModel.ts` | the pure rules: current line, citation to line, splitting cited text, can the player reach a time |
| `copilotApi.ts` | client of `/api/meeting-copilot/{id}` |
| `activity.ts` | speech-activity bars for the feed (from the transcript's own timing, not an audio waveform) |
| `meetingType.ts` | meeting kind (guessed from the title, overridable) and the quick-action chips per kind |
| `meetingsHub.css` | the page's own dark-slate + violet palette, defined once as `--hub-*` variables |

## Rules it keeps

- **Owner only.** The detail view and the chat read owner-only routes. Anyone else gets a plain 404 and sees a
  message. Results (summary, ticks) follow the Phase 3 rule: a reader of a shared meeting can see them.
- **The server holds the truth.** Chat history lives in the database, not in this browser. After every question
  the hook re-reads it, so an answer that was cut off (and so not stored) does not linger.
- **Times.** A line's time is a position the player can seek to; the same times are given to the chat model, and
  the page only makes a cited time clickable when it matches a real line.
- **No broken controls.** No recording: no player. A time after the end of the audio (a recording can be shorter
  than the meeting): not clickable. No transcript: a message.
- Colours go through `--hub-*` variables (the palette guard forbids hex inside rules).

It is shown two ways: the full page `/meetings-hub`, and as a **Workbench tab** (`surfaces/meetingsHub.tsx`, opened from the
sidebar's "Meetings hub" button) with `<MeetingsHub embedded />`: no navigation column, the tab's height, and the address bar
left alone.

See [`__tests__/`](__tests__/README.md).
