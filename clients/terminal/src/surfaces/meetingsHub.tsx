"use client";
/** tab-kind "meetingsHub": the Meetings hub (finished meetings: summary, action items, timed transcript, speaker
 *  rename, per-meeting chat) as a tab of the Workbench, next to Today and the meeting tabs. The same component the
 *  full page `/meetings-hub` shows, minus its navigation column. */
import { registerTab } from "../contributions";
import { MeetingsHub } from "../minutes/hub/MeetingsHub";

function MeetingsHubTab() {
  return <div style={{ height: "100%", minHeight: 0 }}><MeetingsHub embedded /></div>;
}

registerTab("meetingsHub", MeetingsHubTab);
