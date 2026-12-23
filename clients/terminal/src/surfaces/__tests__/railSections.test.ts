/** The sidebar's Live / Upcoming / Recorded grouping (railSections.ts). Pure, so it is driven directly. */
import { describe, it, expect } from "vitest";
import { platformMark, railDuration, railSections } from "../railSections";
import type { MeetingMock } from "../meetingModel";

const row = (p: Partial<MeetingMock> & { id: string }): MeetingMock =>
  ({ title: p.id, when: "", status: "past", platform: "Google Meet", participants: [], mentioned: [], actions: [], transcript: [], insights: [], ...p }) as MeetingMock;

const ids = (l: MeetingMock[]) => l.map((m) => m.id);

describe("railSections", () => {
  it("puts each row in the section its phase names", () => {
    const s = railSections([
      row({ id: "plan", live_status: "scheduled", scheduled_at: "2026-11-06T10:00:00Z" }),
      row({ id: "idle", live_status: "idle" }),
      row({ id: "in", live_status: "active", status: "live", start_time: "2026-11-05T09:00:00Z" }),
      row({ id: "joining", live_status: "joining", status: "live" }),
      row({ id: "done", live_status: "completed", start_time: "2026-11-04T10:00:00Z", end_time: "2026-11-04T10:16:00Z" }),
    ]);
    expect(ids(s.upcoming).sort()).toEqual(["idle", "plan"]);
    expect(ids(s.live).sort()).toEqual(["in", "joining"]);
    expect(ids(s.recorded)).toEqual(["done"]);
  });

  it("leaves out a row that never ran, a deleted one and a duplicate id", () => {
    const s = railSections([
      row({ id: "never", live_status: "failed" }),                                          // failed join, no start_time
      row({ id: "ran-then-failed", live_status: "failed", start_time: "2026-11-04T10:00:00Z" }),
      row({ id: "gone", live_status: "completed", start_time: "2026-11-04T10:00:00Z", artifacts_deleted: true }),
      row({ id: "dup", live_status: "completed", start_time: "2026-11-03T10:00:00Z" }),
      row({ id: "dup", live_status: "completed", start_time: "2026-11-03T10:00:00Z" }),
    ]);
    expect(ids(s.recorded).sort()).toEqual(["dup", "ran-then-failed"]);
  });

  it("orders Upcoming soonest first (undated last) and Recorded newest first", () => {
    const s = railSections([
      row({ id: "later", live_status: "scheduled", scheduled_at: "2026-11-09T10:00:00Z" }),
      row({ id: "undated", live_status: "scheduled", created_at: "2026-11-01T00:00:00Z" }),
      row({ id: "soon", live_status: "scheduled", scheduled_at: "2026-11-06T10:00:00Z" }),
      row({ id: "old", live_status: "completed", start_time: "2026-11-01T10:00:00Z" }),
      row({ id: "new", live_status: "completed", start_time: "2026-11-04T10:00:00Z" }),
      row({ id: "mid", live_status: "completed", start_time: "2026-11-03T10:00:00Z" }),
    ]);
    expect(ids(s.upcoming)).toEqual(["soon", "later", "undated"]);
    expect(ids(s.recorded)).toEqual(["new", "mid", "old"]);
  });

  it("moves the SAME record Upcoming -> Live -> Recorded as its status changes", () => {
    const at = { id: "42", scheduled_at: "2026-11-05T10:00:00Z" };
    const one = (live_status: string, extra: Partial<MeetingMock> = {}) => railSections([row({ ...at, live_status, ...extra })]);

    const planned = one("scheduled");
    expect([ids(planned.upcoming), ids(planned.live), ids(planned.recorded)]).toEqual([["42"], [], []]);

    const inRoom = one("active", { status: "live", start_time: "2026-11-05T10:00:30Z" });
    expect([ids(inRoom.upcoming), ids(inRoom.live), ids(inRoom.recorded)]).toEqual([[], ["42"], []]);

    const over = one("completed", { start_time: "2026-11-05T10:00:30Z", end_time: "2026-11-05T10:25:00Z" });
    expect([ids(over.upcoming), ids(over.live), ids(over.recorded)]).toEqual([[], [], ["42"]]);
  });
});

describe("railDuration", () => {
  it("formats minutes and hours, and is empty without a usable span", () => {
    expect(railDuration({ start_time: "2026-11-04T10:00:00Z", end_time: "2026-11-04T10:16:00Z" })).toBe("16m");
    expect(railDuration({ start_time: "2026-11-04T10:00:00Z", end_time: "2026-11-04T11:05:00Z" })).toBe("1h 05m");
    expect(railDuration({ start_time: "2026-11-04T10:00:00Z", end_time: "2026-11-04T10:00:30Z" })).toBe("30s");
    expect(railDuration({ start_time: "2026-11-04T10:00:00Z" })).toBe("");
    expect(railDuration({ start_time: "2026-11-04T10:05:00Z", end_time: "2026-11-04T10:00:00Z" })).toBe("");
  });
});

describe("platformMark", () => {
  it("names the platform and never falls over on an unknown one", () => {
    expect(platformMark("Google Meet").name).toBe("Google Meet");
    expect(platformMark("zoom").letter).toBe("Z");
    expect(platformMark("teams").name).toBe("Microsoft Teams");
    expect(platformMark(undefined).letter).toBe("•");
  });
});
