/** The browser side of the post-meeting result (surfaces/postprocess.ts): the two pure rules, and the hook
 *  that reads one meeting's result and ticks its checklist. `fetch` is faked; nothing is on the network. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { displayTitle, pollDelayMs, usePostprocess, usePostprocessTitles } from "../postprocess";

describe("displayTitle", () => {
  const row = { title: "Google Meet call" };
  it("prefers a name the person gave, then the stored title, then the default", () => {
    expect(displayTitle({ ...row, title_custom: "Mine" }, { title: "Stored" })).toBe("Mine");
    expect(displayTitle(row, { title: "Stored" })).toBe("Stored");
    expect(displayTitle(row, { title: "   " })).toBe("Google Meet call");
    expect(displayTitle(row, null)).toBe("Google Meet call");
    expect(displayTitle(row, undefined)).toBe("Google Meet call");
  });
});

describe("pollDelayMs", () => {
  it("polls a result being made often, a settled one not at all, and a failed one slowly", () => {
    expect(pollDelayMs(null, false)).toBe(3000);
    expect(pollDelayMs("pending", false)).toBe(4000);
    expect(pollDelayMs("processing", false)).toBe(4000);
    expect(pollDelayMs("none", false)).toBe(8000);
    expect(pollDelayMs("none", true)).toBe(15000);
    expect(pollDelayMs("failed", false)).toBe(30000);
    expect(pollDelayMs("done", false)).toBeNull();
    expect(pollDelayMs("skipped", false)).toBeNull();
  });
});

type Call = { url: string; init?: RequestInit };
let calls: Call[];
let handler: (c: Call) => { status: number; body: unknown };

beforeEach(() => {
  calls = [];
  handler = () => ({ status: 200, body: {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const c = { url, init }; calls.push(c);
    const r = handler(c);
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body } as Response;
  }));
});
afterEach(() => vi.unstubAllGlobals());

const DONE = {
  status: "done", title: "Plan", summary: "S", key_points: ["k"], decisions: [], followup: null,
  action_items: [{ id: "a1", text: "Do it", owner: null, due: null, evidence: "do it now", done: false },
                 { id: "a2", text: "And this", owner: null, due: null, evidence: "and this too", done: false }],
};

describe("usePostprocess", () => {
  it("reads the result and stops polling once it is settled", async () => {
    handler = () => ({ status: 200, body: DONE });
    const { result } = renderHook(() => usePostprocess("3", false));
    await waitFor(() => expect(result.current.pp?.status).toBe("done"));
    expect(calls.map((c) => c.url)).toEqual(["/api/meeting-postprocess/3"]);
    expect(calls.every((c) => !c.init?.method)).toBe(true);
  });

  it("ticks at once, then saves it with the right body", async () => {
    handler = (c) => (c.init?.method === "POST" ? { status: 200, body: {} } : { status: 200, body: DONE });
    const { result } = renderHook(() => usePostprocess("3", false));
    await waitFor(() => expect(result.current.pp?.status).toBe("done"));
    await act(async () => { await result.current.tick("a1", true); });
    expect(result.current.pp?.action_items?.map((i) => i.done)).toEqual([true, false]);
    const post = calls.find((c) => c.init?.method === "POST")!;
    expect(post.url).toBe("/api/meeting-postprocess/3");
    expect(JSON.parse(String(post.init!.body))).toEqual({ action: "tick", item: "a1", done: true });
    expect((post.init!.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });

  it("puts a tick back and says why when the save is refused", async () => {
    handler = (c) => (c.init?.method === "POST" ? { status: 403, body: { detail: "only the meeting's owner can change its result" } } : { status: 200, body: DONE });
    const { result } = renderHook(() => usePostprocess("3", false));
    await waitFor(() => expect(result.current.pp?.status).toBe("done"));
    await act(async () => { await result.current.tick("a2", true); });
    expect(result.current.pp?.action_items?.map((i) => i.done)).toEqual([false, false]);
    expect(result.current.error).toContain("owner");
  });

  it("retry queues it and shows it as pending straight away", async () => {
    let first = true;
    handler = (c) => {
      if (c.init?.method === "POST") return { status: 200, body: { queued: true } };
      if (first) { first = false; return { status: 200, body: { status: "failed", message: "model busy or failing (429)" } }; }
      return { status: 200, body: { status: "pending" } };
    };
    const { result } = renderHook(() => usePostprocess("3", false));
    await waitFor(() => expect(result.current.pp?.status).toBe("failed"));
    await act(async () => { await result.current.retry(); });
    expect(JSON.parse(String(calls.find((c) => c.init?.method === "POST")!.init!.body))).toEqual({ action: "retry" });
    await waitFor(() => expect(result.current.pp?.status).toBe("pending"));
  });

  it("reports a failed request instead of showing nothing", async () => {
    handler = () => ({ status: 503, body: { detail: "Post-meeting processing is not set up" } });
    const { result } = renderHook(() => usePostprocess("3", false));
    await waitFor(() => expect(result.current.error).toContain("not set up"));
    expect(result.current.pp).toBeNull();
  });

  it("does nothing without a meeting", async () => {
    renderHook(() => usePostprocess(null, false));
    expect(calls).toEqual([]);
  });
});

describe("usePostprocessTitles", () => {
  it("asks once for the whole list and keys the answers by meeting id", async () => {
    handler = () => ({ status: 200, body: { items: [{ meeting_id: 3, status: "done", title: "Plan", title_source: "generated" }] } });
    const { result } = renderHook(() => usePostprocessTitles(["3", "4"]));
    await waitFor(() => expect(result.current["3"]?.title).toBe("Plan"));
    expect(calls[0].url).toBe("/api/meeting-postprocess?ids=3,4");
    expect(result.current["4"]).toBeUndefined();
  });

  it("asks for nothing when there are no ids", async () => {
    renderHook(() => usePostprocessTitles([]));
    expect(calls).toEqual([]);
  });
});
