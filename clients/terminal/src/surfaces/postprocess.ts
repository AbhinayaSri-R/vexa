"use client";
/** The post-meeting result in the browser: its types, two pure rules, and the hooks that read it.
 *
 *  The worker (core/meetings/services/postprocess) makes the result; `/api/meeting-postprocess` serves it
 *  after checking the signed-in person may read the meeting. Nothing here calls a model. */
import { useCallback, useEffect, useRef, useState } from "react";

export type PostprocessStatus = "none" | "pending" | "processing" | "done" | "failed" | "skipped";

export interface ActionItem { id: string; text: string; owner: string | null; due: string | null; evidence: string; done: boolean }
export interface Decision { id: string; text: string; evidence: string }
export interface Followup { reason: string; agenda: string[]; timeframe: string | null }

export interface Postprocess {
  status: PostprocessStatus;
  title?: string | null;
  title_source?: "calendar" | "planned" | "generated" | null;
  summary?: string | null;
  key_points?: string[];
  action_items?: ActionItem[];
  decisions?: Decision[];
  followup?: Followup | null;
  message?: string | null;
  model?: string | null;
}

export interface PostprocessLight { meeting_id: number; status: PostprocessStatus; title: string | null; title_source: string | null }

/** The title a row shows: a name the person gave it, else the stored title (calendar, planned or generated),
 *  else the row's own default label. */
export function displayTitle(m: { title: string; title_custom?: string }, pp?: { title?: string | null } | null): string {
  return m.title_custom || (pp?.title && pp.title.trim()) || m.title;
}

/** How long to wait before asking again, or null to stop. A result that is still being made is asked for
 *  often; one that has not been queued yet (a meeting still running, or just ended) a little less; a
 *  settled one rarely, since the worker can still retry a failure or refresh a result on its own. */
export function pollDelayMs(status: PostprocessStatus | null, meetingLive: boolean): number | null {
  if (status === null) return 3000;
  if (status === "pending" || status === "processing") return 4000;
  if (status === "none") return meetingLive ? 15000 : 8000;
  if (status === "failed") return 30000;
  return null;                                  // done · skipped
}

async function getJson<T>(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; body: T | null }> {
  try {
    const r = await fetch(url, { cache: "no-store", ...init });
    return { ok: r.ok, status: r.status, body: (await r.json().catch(() => null)) as T | null };
  } catch {
    return { ok: false, status: 0, body: null };
  }
}

/** Titles and statuses for a list of meetings, refreshed every 30 s. Absent ids simply have no entry. */
export function usePostprocessTitles(ids: string[]): Record<string, PostprocessLight> {
  const [byId, setById] = useState<Record<string, PostprocessLight>>({});
  const key = ids.join(",");
  useEffect(() => {
    if (!key) return;
    let stop = false;
    const load = async () => {
      const r = await getJson<{ items?: PostprocessLight[] }>(`/api/meeting-postprocess?ids=${key}`);
      if (stop || !r.ok || !r.body?.items) return;
      setById((prev) => {
        const next = { ...prev };
        for (const it of r.body!.items!) next[String(it.meeting_id)] = it;
        return next;
      });
    };
    void load();
    const t = window.setInterval(load, 30000);
    return () => { stop = true; window.clearInterval(t); };
  }, [key]);
  return byId;
}

export interface PostprocessView {
  pp: Postprocess | null;            // null until the first answer
  error: string | null;
  busy: boolean;
  tick: (itemId: string, done: boolean) => Promise<void>;
  retry: () => Promise<void>;
}

/** One meeting's result: fetched, then polled while it is still being made. */
export function usePostprocess(meetingId: string | null, meetingLive: boolean): PostprocessView {
  const [pp, setPp] = useState<Postprocess | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);                  // bumped to ask again at once (after a retry)
  const live = useRef(meetingLive);
  live.current = meetingLive;

  useEffect(() => {
    setPp(null); setError(null);
    if (!meetingId) return;
    let stop = false;
    let timer: number | undefined;
    const load = async () => {
      const r = await getJson<Postprocess & { detail?: string }>(`/api/meeting-postprocess/${encodeURIComponent(meetingId)}`);
      if (stop) return;
      let status: PostprocessStatus | null = null;
      if (r.ok && r.body) { setPp(r.body); setError(null); status = r.body.status; }
      else setError(r.body?.detail || (r.status === 0 ? "Could not reach the server." : `Request failed (${r.status}).`));
      const wait = pollDelayMs(status, live.current);
      if (wait !== null && !stop) timer = window.setTimeout(load, wait);
    };
    void load();
    return () => { stop = true; if (timer) window.clearTimeout(timer); };
  }, [meetingId, nonce]);

  const post = useCallback(async (body: unknown) => {
    if (!meetingId) return { ok: false, detail: "no meeting" };
    const r = await getJson<{ detail?: string }>(`/api/meeting-postprocess/${encodeURIComponent(meetingId)}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    return { ok: r.ok, detail: r.body?.detail };
  }, [meetingId]);

  const tick = useCallback(async (itemId: string, done: boolean) => {
    const before = pp;
    setPp((p) => p && { ...p, action_items: (p.action_items ?? []).map((i) => (i.id === itemId ? { ...i, done } : i)) });
    const r = await post({ action: "tick", item: itemId, done });
    if (!r.ok) { setPp(before); setError(r.detail || "Could not save that tick."); }
  }, [pp, post]);

  const retry = useCallback(async () => {
    setBusy(true); setError(null);
    const r = await post({ action: "retry" });
    setBusy(false);
    if (!r.ok) { setError(r.detail || "Could not queue that."); return; }
    setPp({ status: "pending" });
    setNonce((n) => n + 1);
  }, [post]);

  return { pp, error, busy, tick, retry };
}
