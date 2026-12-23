/** The detail view's pure rules (detailModel.ts): current line, citations, seeking. */
import { describe, expect, it } from "vitest";
import { GAP_S, canSeek, currentLineIndex, fmtClock, lineForCitation, seekTarget, splitCitations, type DetailLine } from "../detailModel";

// the shape of a real meeting: runs of speech with silences between, one overlap (lines 3 and 4)
const L = (i: number, t: number, end: number, speaker = "A"): DetailLine => ({ i, t, end, speaker, original: speaker, text: `line ${i}` });
const LINES = [L(0, 79.7, 90.7), L(1, 93.8, 104.3), L(2, 109.9, 140.1), L(3, 154.7, 165.7), L(4, 165.5, 171.9), L(5, 218.5, 230.0)];

describe("fmtClock", () => {
  it("is mm:ss, then h:mm:ss from an hour", () => {
    expect([0, 59.9, 79, 754, 3600, 3725].map(fmtClock)).toEqual(["00:00", "00:59", "01:19", "12:34", "1:00:00", "1:02:05"]);
    expect(fmtClock(-4)).toBe("00:00");
    expect(fmtClock(NaN)).toBe("00:00");
  });
});

describe("currentLineIndex", () => {
  it("is -1 before the first line, with no time, and with no lines", () => {
    expect(currentLineIndex(LINES, 10)).toBe(-1);
    expect(currentLineIndex(LINES, null)).toBe(-1);
    expect(currentLineIndex(LINES, undefined)).toBe(-1);
    expect(currentLineIndex(LINES, NaN)).toBe(-1);
    expect(currentLineIndex([], 50)).toBe(-1);
  });
  it("is the line being spoken, from its start up to its end", () => {
    expect(currentLineIndex(LINES, 79.7)).toBe(0);
    expect(currentLineIndex(LINES, 85)).toBe(0);
    expect(currentLineIndex(LINES, 100)).toBe(1);
    expect(currentLineIndex(LINES, 125)).toBe(2);
  });
  it("stays on a line briefly after it ends, then is -1 in the silence", () => {
    expect(currentLineIndex(LINES, 90.7 + GAP_S - 0.1)).toBe(0);
    expect(currentLineIndex(LINES, 90.7 + GAP_S + 0.1)).toBe(-1);
    expect(currentLineIndex(LINES, 190)).toBe(-1);             // long silence after line 4
    expect(currentLineIndex(LINES, 500)).toBe(-1);             // past everything
  });
  it("picks the later-starting line where two overlap", () => {
    expect(currentLineIndex(LINES, 165.6)).toBe(4);
    expect(currentLineIndex(LINES, 160)).toBe(3);
  });
  it("is a binary search that agrees with a plain scan everywhere", () => {
    const scan = (t: number) => { let k = -1; LINES.forEach((l, i) => { if (l.t <= t) k = i; }); return k >= 0 && t > LINES[k].end + GAP_S ? -1 : k; };
    for (let t = 0; t < 260; t += 0.37) expect(currentLineIndex(LINES, t)).toBe(scan(t));
  });
});

describe("lineForCitation", () => {
  it("resolves a cited second to the line starting nearest to it, within 2 s", () => {
    expect(lineForCitation(79, LINES)).toBe(0);               // [01:19] -> the line at 79.7
    expect(lineForCitation(94, LINES)).toBe(1);
    expect(lineForCitation(165, LINES)).toBe(4);              // 165.5 is nearer than 154.7
  });
  it("is null when no line starts near it: an invented time", () => {
    expect(lineForCitation(9 * 60, LINES)).toBeNull();
    expect(lineForCitation(100, LINES)).toBeNull();
    expect(lineForCitation(79, [])).toBeNull();
  });
});

describe("splitCitations", () => {
  it("makes real citations clickable and leaves invented ones as text", () => {
    const parts = splitCitations("He said so [01:19], then again [01:34], but never [09:00].", LINES);
    expect(parts.map((p) => (p.kind === "cite" ? `cite:${p.raw}:${p.line}` : "text"))).toEqual([
      "text", "cite:[01:19]:0", "text", "cite:[01:34]:1", "text", "cite:[09:00]:null", "text",
    ]);
    expect(parts.filter((p) => p.kind === "text").map((p) => (p as { text: string }).text).join("")).toBe("He said so , then again , but never .");
  });
  it("understands h:mm:ss and ignores things that are not citations", () => {
    const long = [L(0, 3725, 3730)];
    const p = splitCitations("at [1:02:05] and 01:19 and [1:2] and [x]", long);
    expect(p.filter((x) => x.kind === "cite")).toEqual([{ kind: "cite", raw: "[1:02:05]", seconds: 3725, line: 0 }]);
  });
  it("returns the whole text when there is nothing to cite, and nothing for empty text", () => {
    expect(splitCitations("no times here", LINES)).toEqual([{ kind: "text", text: "no times here" }]);
    expect(splitCitations("", LINES)).toEqual([]);
  });
});

describe("canSeek / seekTarget", () => {
  const audio = { duration_s: 584 };
  it("needs a recording, and a time inside it (a recording can be shorter than the meeting)", () => {
    expect(canSeek(null, 10)).toBe(false);
    expect(canSeek(undefined, 10)).toBe(false);
    expect(canSeek(audio, 0)).toBe(true);
    expect(canSeek(audio, 583.9)).toBe(true);
    expect(canSeek(audio, 584)).toBe(false);
    expect(canSeek(audio, 900)).toBe(false);
    expect(canSeek(audio, -1)).toBe(false);
    expect(canSeek(audio, NaN)).toBe(false);
  });
  it("starts a half second early but never before zero", () => {
    expect(seekTarget(79.7)).toBeCloseTo(79.2);
    expect(seekTarget(0.2)).toBe(0);
  });
});
