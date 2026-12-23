/** The detail and chat hooks (useMeeting.ts). `fetch` is faked, including a chunked text stream; no network. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useMeetingChat, useMeetingDetail } from "../useMeeting";

type Call = { url: string; method: string; body?: unknown };
let calls: Call[];
let route: (c: Call) => { status: number; json?: unknown; chunks?: string[]; failAfterChunks?: boolean };

function reply(r: ReturnType<typeof route>): Response {
  const ok = r.status >= 200 && r.status < 300;
  const enc = new TextEncoder();
  const chunks = r.chunks ?? [];
  let i = 0;
  return {
    ok, status: r.status, json: async () => r.json ?? {},
    body: r.chunks ? { getReader: () => ({ read: async () => (i < chunks.length ? { done: false, value: enc.encode(chunks[i++]) } : { done: true, value: undefined }) }) } : null,
  } as unknown as Response;
}

beforeEach(() => {
  calls = [];
  route = () => ({ status: 200, json: {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const c: Call = { url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    return reply(route(c));
  }));
});
afterEach(() => vi.unstubAllGlobals());

const DETAIL = {
  meeting_id: 3, status: "completed", platform: "google_meet", audio: { recording_id: 5, media_file_id: 7, duration_s: 584, origin_exact: true },
  origin_source: "capture_started_at_ms", lines: [{ i: 0, t: 79.7, end: 90.7, speaker: "A", original: "A", text: "hi" }], speakers: [{ original: "A", display: "A", lines: 1 }],
};

describe("useMeetingDetail", () => {
  it("loads the detail", async () => {
    route = () => ({ status: 200, json: DETAIL });
    const { result } = renderHook(() => useMeetingDetail("3", true));
    await waitFor(() => expect(result.current.state).toBe("ready"));
    expect(result.current.detail?.lines).toHaveLength(1);
    expect(calls.map((c) => c.url)).toEqual(["/api/meeting-detail/3"]);
  });

  it("says forbidden on a 404: not the owner, or no such meeting", async () => {
    route = () => ({ status: 404, json: { detail: "no such meeting" } });
    const { result } = renderHook(() => useMeetingDetail("3", true));
    await waitFor(() => expect(result.current.state).toBe("forbidden"));
    expect(result.current.detail).toBeNull();
  });

  it("reports another failure with its reason", async () => {
    route = () => ({ status: 502, json: { detail: "the meeting worker is not reachable" } });
    const { result } = renderHook(() => useMeetingDetail("3", true));
    await waitFor(() => expect(result.current.state).toBe("error"));
    expect(result.current.error).toContain("not reachable");
  });

  it("fetches nothing when disabled or without a meeting", async () => {
    renderHook(() => useMeetingDetail("3", false));
    renderHook(() => useMeetingDetail(null, true));
    expect(calls).toEqual([]);
  });

  it("renames a speaker, then re-reads so the new name shows", async () => {
    let renamed = false;
    route = (c) => (c.method === "POST" ? (renamed = true, { status: 200, json: { ok: true } })
      : { status: 200, json: renamed ? { ...DETAIL, lines: [{ ...DETAIL.lines[0], speaker: "Asha" }] } : DETAIL });
    const { result } = renderHook(() => useMeetingDetail("3", true));
    await waitFor(() => expect(result.current.state).toBe("ready"));
    let err: string | null = "x";
    await act(async () => { err = await result.current.rename("A", "Asha"); });
    expect(err).toBeNull();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ action: "rename", original: "A", display: "Asha" });
    await waitFor(() => expect(result.current.detail?.lines[0].speaker).toBe("Asha"));
  });

  it("returns the reason when a rename is refused", async () => {
    route = (c) => (c.method === "POST" ? { status: 404, json: { detail: "this meeting has no speaker by that name" } } : { status: 200, json: DETAIL });
    const { result } = renderHook(() => useMeetingDetail("3", true));
    await waitFor(() => expect(result.current.state).toBe("ready"));
    let err: string | null = null;
    await act(async () => { err = await result.current.rename("Nobody", "X"); });
    expect(err).toContain("no speaker");
  });
});

describe("useMeetingChat", () => {
  const STORED = [{ id: 1, role: "user", content: "q1" }, { id: 2, role: "assistant", content: "a1 [01:19]" }];

  it("loads the stored history", async () => {
    route = () => ({ status: 200, json: { messages: STORED } });
    const { result } = renderHook(() => useMeetingChat("3", true));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.messages.map((m) => m.content)).toEqual(["q1", "a1 [01:19]"]);
    expect(result.current.forbidden).toBe(false);
  });

  it("has no chat to show for a meeting that is not yours", async () => {
    route = () => ({ status: 404, json: { detail: "no such meeting" } });
    const { result } = renderHook(() => useMeetingChat("3", true));
    await waitFor(() => expect(result.current.forbidden).toBe(true));
    expect(result.current.messages).toEqual([]);
  });

  it("streams an answer, then shows exactly what the server stored", async () => {
    let stored = STORED.slice();
    route = (c) => {
      if (c.method === "POST") { stored = [...stored, { id: 3, role: "user", content: "q2" }, { id: 4, role: "assistant", content: "He said so [01:33]." }]; return { status: 200, chunks: ["He said ", "so [01:33]."] }; }
      return { status: 200, json: { messages: stored } };
    };
    const { result } = renderHook(() => useMeetingChat("3", true));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    let ok = false;
    await act(async () => { ok = await result.current.ask("q2", "general"); });
    expect(ok).toBe(true);
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ question: "q2", kind: "general" });
    expect(result.current.messages.map((m) => m.content)).toEqual(["q1", "a1 [01:19]", "q2", "He said so [01:33]."]);
    expect(result.current.busy).toBe(false);
  });

  it("a failed question leaves no ghost in the history and says why", async () => {
    route = (c) => (c.method === "POST" ? { status: 502, json: { detail: "model busy or failing (429)" } } : { status: 200, json: { messages: STORED } });
    const { result } = renderHook(() => useMeetingChat("3", true));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    let ok = true;
    await act(async () => { ok = await result.current.ask("q2", "general"); });
    expect(ok).toBe(false);
    expect(result.current.error).toContain("429");
    expect(result.current.messages.map((m) => m.content)).toEqual(["q1", "a1 [01:19]"]);     // the unanswered q2 is gone
    expect(result.current.busy).toBe(false);
  });

  it("ignores an empty question and does not call the server", async () => {
    route = () => ({ status: 200, json: { messages: [] } });
    const { result } = renderHook(() => useMeetingChat("3", true));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    let ok = true;
    await act(async () => { ok = await result.current.ask("   ", "general"); });
    expect(ok).toBe(false);
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
  });

  it("loads nothing when disabled", async () => {
    renderHook(() => useMeetingChat("3", false));
    expect(calls).toEqual([]);
  });
});
