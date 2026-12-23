/** The sidebar's three meeting sections, from the SAME list the Today page reads.
 *
 *  Live      — a bot is in, or heading to, the room.
 *  Upcoming  — planned and not yet started: calendar imports and "Plan a meeting" rows alike, soonest first.
 *  Recorded  — ran and ended, newest first. A row that never started (a failed join with no start time) is
 *              not a recording and is left out, the same rule Today's past feed applies.
 *
 *  The phase of a row is `meetingPhase`, the one definition the meeting page, Today and the chat chip
 *  share, so a meeting moves between the sections exactly when it moves between them everywhere else.
 *  Pure: no store, no clock, no DOM. */
import { meetingPhase, type MeetingMock } from "./meetingModel";

export interface RailSections {
  live: MeetingMock[];
  upcoming: MeetingMock[];
  recorded: MeetingMock[];
}

const ms = (iso?: string | null): number => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : NaN;
};

/** When a row happened or is due: its start, else its scheduled time, else when it was made. */
export function railTime(m: MeetingMock): number {
  const t = ms(m.start_time);
  if (Number.isFinite(t)) return t;
  const s = ms(m.scheduled_at);
  if (Number.isFinite(s)) return s;
  const c = ms(m.created_at);
  return Number.isFinite(c) ? c : 0;
}

export function railSections(meetings: readonly MeetingMock[]): RailSections {
  const live: MeetingMock[] = [];
  const upcoming: MeetingMock[] = [];
  const recorded: MeetingMock[] = [];
  const seen = new Set<string>();
  for (const m of meetings) {
    if (!m?.id || seen.has(m.id) || m.artifacts_deleted) continue;
    seen.add(m.id);
    const phase = meetingPhase(m);
    if (phase === "live") live.push(m);
    else if (phase === "prep") upcoming.push(m);
    else if (m.start_time) recorded.push(m);
  }
  live.sort((a, b) => railTime(b) - railTime(a));
  // Soonest first. A planned row with no time yet sorts after the dated ones.
  const due = (m: MeetingMock) => { const t = ms(m.scheduled_at); return Number.isFinite(t) ? t : Infinity; };
  upcoming.sort((a, b) => (due(a) === due(b) ? railTime(a) - railTime(b) : due(a) - due(b)));
  recorded.sort((a, b) => railTime(b) - railTime(a));
  return { live, upcoming, recorded };
}

/** "16m", "1h 05m"; empty when the run has no usable start and end. */
export function railDuration(m: Pick<MeetingMock, "start_time" | "end_time">): string {
  const a = ms(m.start_time), b = ms(m.end_time);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return "";
  if (b - a < 60_000) return `${Math.max(1, Math.round((b - a) / 1000))}s`;   // judged BEFORE rounding to minutes
  const mins = Math.round((b - a) / 60000);
  return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`;
}

/** The short mark a row shows for its platform: a letter and a colour token, never a brand logo. */
export function platformMark(platform: string | undefined): { letter: string; token: string; name: string } {
  const p = (platform ?? "").toLowerCase();
  if (p.includes("meet")) return { letter: "M", token: "--green", name: "Google Meet" };
  if (p.includes("zoom")) return { letter: "Z", token: "--blue", name: "Zoom" };
  if (p.includes("teams")) return { letter: "T", token: "--meeting", name: "Microsoft Teams" };
  if (p.includes("jitsi")) return { letter: "J", token: "--t2", name: "Jitsi" };
  return { letter: "•", token: "--t3", name: platform || "Meeting" };
}
