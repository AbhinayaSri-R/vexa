/** Speech-activity bars for a meeting: how much of each slice of the call had someone talking.
 *
 *  Computed from the transcript's own timing, so it is honest about what it shows: tall where people
 *  spoke, flat in silence. It is NOT an audio waveform and needs no recording. */
import type { TranscriptLine } from "../../surfaces/meetingModel";

export const BAR_COUNT = 44;
const SPEECH_SECONDS_PER_WORD = 0.4;   // used only when a line carries no end time

export interface Activity {
  bars: number[];            // BAR_COUNT values in 0..1
  durationSec: number;       // span covered by the transcript
}

export function speechActivity(lines: readonly TranscriptLine[]): Activity | null {
  const timed = lines.filter((l) => l.offsetSeconds != null || l.tsMs != null);
  if (!timed.length) return null;

  const firstMs = Math.min(...timed.filter((l) => l.tsMs != null).map((l) => l.tsMs as number), Infinity);
  const spans: [number, number][] = [];
  for (const l of timed) {
    const start = l.offsetSeconds ?? ((l.tsMs as number) - firstMs) / 1000;
    const end = l.endMs != null && l.tsMs != null
      ? start + Math.max(0, (l.endMs - l.tsMs) / 1000)
      : start + Math.max(1, l.text.trim().split(/\s+/).length * SPEECH_SECONDS_PER_WORD);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) spans.push([Math.max(0, start), end]);
  }
  if (!spans.length) return null;

  const total = Math.max(...spans.map((s) => s[1]));
  if (!(total > 0)) return null;
  const bucket = total / BAR_COUNT;
  const acc = new Array<number>(BAR_COUNT).fill(0);
  for (const [s, e] of spans) {
    const from = Math.min(BAR_COUNT - 1, Math.floor(s / bucket));
    const to = Math.min(BAR_COUNT - 1, Math.floor((e - 1e-9) / bucket));
    for (let i = from; i <= to; i++) {
      const lo = Math.max(s, i * bucket), hi = Math.min(e, (i + 1) * bucket);
      if (hi > lo) acc[i] += hi - lo;
    }
  }
  return { bars: acc.map((v) => Math.min(1, v / bucket)), durationSec: total };
}
