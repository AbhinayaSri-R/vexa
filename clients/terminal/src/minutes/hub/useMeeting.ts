"use client";
/** The two hooks the detail view and the chat stand on. Neither keeps its own copy of the truth: the detail comes
 *  from `/api/meeting-detail`, the chat history from `/api/meeting-copilot`, and after a change both re-read it. */
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiFail, loadHistory, streamAnswer, type Msg } from "./copilotApi";
import type { MeetingDetailData } from "./detailModel";
import type { MeetingKind } from "./meetingType";

export type DetailState = "idle" | "loading" | "ready" | "forbidden" | "error";

export interface DetailView {
  detail: MeetingDetailData | null;
  state: DetailState;                       // forbidden = not the owner (or no such meeting): the server says 404 for both
  error: string | null;
  rename: (original: string, display: string | null) => Promise<string | null>;   // an error message, or null on success
}

/** One meeting's timed transcript, speakers and recording. Owner only; `enabled` false fetches nothing. */
export function useMeetingDetail(meetingId: string | null, enabled: boolean): DetailView {
  const [detail, setDetail] = useState<MeetingDetailData | null>(null);
  const [state, setState] = useState<DetailState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    setDetail(null); setError(null);
    if (!meetingId || !enabled) { setState("idle"); return; }
    let stop = false;
    setState("loading");
    void (async () => {
      try {
        const r = await fetch(`/api/meeting-detail/${encodeURIComponent(meetingId)}`, { cache: "no-store" });
        if (stop) return;
        if (r.status === 404) { setState("forbidden"); return; }
        const body = (await r.json().catch(() => null)) as (MeetingDetailData & { detail?: string }) | null;
        if (!r.ok || !body) { setError(body?.detail || `Request failed (${r.status}).`); setState("error"); return; }
        setDetail(body); setState("ready");
      } catch {
        if (!stop) { setError("Could not reach the server."); setState("error"); }
      }
    })();
    return () => { stop = true; };
  }, [meetingId, enabled, nonce]);

  const rename = useCallback(async (original: string, display: string | null) => {
    if (!meetingId) return "no meeting";
    try {
      const r = await fetch(`/api/meeting-detail/${encodeURIComponent(meetingId)}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "rename", original, display }),
      });
      if (!r.ok) return ((await r.json().catch(() => ({}))) as { detail?: string }).detail || `Request failed (${r.status}).`;
      setNonce((n) => n + 1);                // re-read: every line of that speaker now shows the new name
      return null;
    } catch { return "Could not reach the server."; }
  }, [meetingId]);

  return { detail, state, error, rename };
}

export interface ChatView {
  messages: Msg[];
  loaded: boolean;
  forbidden: boolean;                       // not the owner: there is no chat to show
  busy: boolean;
  error: string | null;
  /** Ask a question. Resolves true when answered and stored; false when it failed (nothing was stored). */
  ask: (question: string, kind: MeetingKind) => Promise<boolean>;
}

/** One meeting's stored chat. */
export function useMeetingChat(meetingId: string | null, enabled: boolean): ChatView {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef(meetingId);
  current.current = meetingId;

  const reload = useCallback(async (id: string) => {
    try {
      const msgs = await loadHistory(id);
      if (current.current === id) { setMessages(msgs); setForbidden(false); setLoaded(true); }
    } catch (e) {
      if (current.current !== id) return;
      if (e instanceof ApiFail && e.status === 404) setForbidden(true);
      else setError(e instanceof Error ? e.message : "Could not load the chat.");
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    setMessages([]); setLoaded(false); setForbidden(false); setError(null); setBusy(false);
    if (meetingId && enabled) void reload(meetingId);
  }, [meetingId, enabled, reload]);

  const ask = useCallback(async (question: string, kind: MeetingKind) => {
    const id = meetingId;
    const q = question.trim();
    if (!id || !q || busy) return false;
    setBusy(true); setError(null);
    setMessages((m) => [...m, { role: "user", content: q }, { role: "assistant", content: "" }]);
    let ok = false;
    try {
      await streamAnswer(id, q, kind, (soFar) => {
        if (current.current !== id) return;
        setMessages((m) => { const l = [...m]; l[l.length - 1] = { role: "assistant", content: soFar }; return l; });
      });
      ok = true;
    } catch (e) {
      if (current.current === id) setError(e instanceof Error ? e.message : "The question could not be answered.");
    } finally {
      setBusy(false);
    }
    await reload(id);                        // the server's copy is the truth: a failed or cut-off answer is not in it
    return ok;
  }, [meetingId, busy, reload]);

  return { messages, loaded, forbidden, busy, error, ask };
}
