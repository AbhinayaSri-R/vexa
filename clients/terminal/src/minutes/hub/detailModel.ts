/** The detail view's data shapes and the rules that must be exactly right: they are pure, so they are tested.
 *
 *  A line's `t` is seconds from the audio's own start (the worker decides that once), so `t` is a position the
 *  player can seek to, and a `[mm:ss]` the chat cites is a `t` the page can resolve to a line. */

export interface DetailLine {
  i: number;
  t: number;                 // seconds from the audio's start
  end: number;
  speaker: string;           // the name shown (a rename applied)
  original: string;          // the transcript's own label (what a rename is keyed on)
  text: string;
  segment_id?: string | null;
}
export interface DetailSpeaker { original: string; display: string; lines: number }
export interface DetailAudio {
  recording_id: number | string;
  media_file_id: number | string;
  format?: string | null;
  duration_s: number;
  origin_exact: boolean;     // false = an older recording without its own start time: times are approximate
}
export interface MeetingDetailData {
  meeting_id: number;
  status: string;
  platform: string;
  audio: DetailAudio | null;
  origin_source: string;
  lines: DetailLine[];
  speakers: DetailSpeaker[];
}

export const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

/** `mm:ss`, or `h:mm:ss` from an hour on: the form the chat is told to cite. */
export function fmtClock(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

/** Lines that start this long after the previous one ended leave a gap: nothing is "current" inside it. */
export const GAP_S = 2.5;

/** Index of the line being spoken at playback time `t`, or -1 (before the first line, or in a silence).
 *  Lines are in time order; where two overlap, the later-starting one wins. */
export function currentLineIndex(lines: readonly DetailLine[], t: number | null | undefined): number {
  if (t === null || t === undefined || !Number.isFinite(t) || !lines.length) return -1;
  let lo = 0, hi = lines.length - 1, idx = -1;
  while (lo <= hi) {                                   // last line with start <= t
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (idx < 0) return -1;
  return t > lines[idx].end + GAP_S ? -1 : idx;
}

/** The line a cited time points at: the one starting nearest to it, within `tolerance` seconds, else null. */
export function lineForCitation(seconds: number, lines: readonly DetailLine[], tolerance = 2): number | null {
  let best: number | null = null, bestD = Infinity;
  for (const ln of lines) {
    const d = Math.abs(ln.t - seconds);
    if (d <= tolerance && d < bestD) { best = ln.i; bestD = d; }
  }
  return best;
}

export type Piece =
  | { kind: "text"; text: string }
  | { kind: "cite"; raw: string; seconds: number; line: number | null };

const CITE = /\[(\d{1,3}):(\d{2})(?::(\d{2}))?\]/g;

/** Chat text split into plain pieces and `[mm:ss]` citations. A citation carries the line it resolves to, or null
 *  when it points at no real line (then it is shown as plain text: it is not a link to nowhere). */
export function splitCitations(text: string, lines: readonly DetailLine[]): Piece[] {
  const out: Piece[] = [];
  let last = 0;
  for (const m of text.matchAll(CITE)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ kind: "text", text: text.slice(last, at) });
    const seconds = m[3] !== undefined ? +m[1] * 3600 + +m[2] * 60 + +m[3] : +m[1] * 60 + +m[2];
    out.push({ kind: "cite", raw: m[0], seconds, line: lineForCitation(seconds, lines) });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}

/** Can the player reach this time? Not when there is no recording, or the time is past the end of the audio
 *  (a recording can be shorter than the meeting). */
export function canSeek(audio: Pick<DetailAudio, "duration_s"> | null | undefined, t: number): boolean {
  return !!audio && Number.isFinite(t) && t >= 0 && t < audio.duration_s;
}

/** Start playing a little before the line, so its first word is not clipped. */
export const LEAD_IN_S = 0.5;
export const seekTarget = (t: number): number => Math.max(0, t - LEAD_IN_S);
