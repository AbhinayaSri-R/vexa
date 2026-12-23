import { describe, expect, it } from "vitest";
import { toIso } from "../AddMeeting";

describe("toIso", () => {
  it("turns a datetime-local value into an ISO instant", () => {
    const iso = toIso("2026-11-06T15:30");
    expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(new Date(iso as string).getTime()).toBe(new Date("2026-11-06T15:30").getTime());
  });
  it("is null for empty or invalid input", () => {
    expect(toIso("")).toBeNull();
    expect(toIso("not a time")).toBeNull();
  });
});
