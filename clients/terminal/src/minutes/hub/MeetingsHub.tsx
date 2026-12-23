"use client";
/** MEETINGS HUB — the whole page: a feed of meetings in the centre (or, once one is opened, that meeting's detail
 *  view), and on the right the chat that belongs to the selected meeting.
 *
 *  The feed reads the same meetings store the Terminal's Calls list reads (`useLiveMeetings`). The detail view and
 *  the chat read the post-meeting worker through owner-only routes, so each meeting has its own conversation, kept
 *  in the database, and the model sees only that meeting's transcript and notes. */
import { useEffect, useMemo, useRef, useState } from "react";
import { fetchDurableTranscript, useLiveMeetings } from "../../surfaces/liveMeetings";
import { meetingPhase, type MeetingMock } from "../../surfaces/meetingModel";
import { displayTitle, usePostprocessTitles } from "../../surfaces/postprocess";
import { railSections } from "../../surfaces/railSections";
import { speechActivity, type Activity } from "./activity";
import { MeetingChat } from "./MeetingChat";
import { MeetingDetail } from "./MeetingDetail";
import { PostprocessCard } from "./PostprocessCard";
import type { LineFocus } from "./TranscriptView";
import { useMeetingDetail } from "./useMeeting";
import { KINDS, guessKind, readKind, writeKind, type MeetingKind } from "./meetingType";
import "./meetingsHub.css";
import { AddMeeting } from "./AddMeeting";

type Info = { activity: Activity | null; speakers: string[]; lines: number };

const MAX_PREVIEWED = 40;

function atOf(m: MeetingMock): string | undefined {
  return m.start_time ?? m.scheduled_at ?? m.created_at ?? undefined;
}
function dateLabel(iso?: string): string {
  const d = iso ? new Date(iso) : null;
  if (!d || !Number.isFinite(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}
function timeLabel(iso?: string): string {
  const d = iso ? new Date(iso) : null;
  if (!d || !Number.isFinite(d.getTime())) return "";
  return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}
function durationLabel(sec: number | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec < 1) return "";
  if (sec < 60) return `${Math.round(sec)}s`;
  const mins = Math.round(sec / 60);
  return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`;
}
function runSeconds(m: MeetingMock, info?: Info): number | undefined {
  if (m.start_time && m.end_time) {
    const s = (Date.parse(m.end_time) - Date.parse(m.start_time)) / 1000;
    if (Number.isFinite(s) && s > 0) return s;
  }
  return info?.activity?.durationSec;
}
function initials(name: string): string {
  const parts = name.replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}
function hue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
}

function Wave({ bars }: { bars: number[] | undefined }) {
  const data = bars ?? new Array(44).fill(0.08);
  return (
    <div className={`hub-wave${bars ? "" : " hub-wave-idle"}`} aria-hidden="true">
      {data.map((v, i) => <i key={i} style={{ height: `${Math.round(4 + v * 26)}px` }} />)}
    </div>
  );
}

function Avatars({ names }: { names: string[] }) {
  const shown = names.slice(0, 4);
  return (
    <div className="hub-avatars" title={names.join(", ")}>
      {shown.map((n) => <span key={n} style={{ background: `hsl(${hue(n)} 68% 58%)` }}>{initials(n)}</span>)}
      {names.length > shown.length && <span className="hub-more">+{names.length - shown.length}</span>}
    </div>
  );
}

const SECTIONS = [
  { key: "live", label: "Live", empty: "" },
  { key: "upcoming", label: "Upcoming", empty: "Nothing scheduled. Use + Add to plan a meeting." },
  { key: "recorded", label: "Recorded", empty: "No recordings yet." },
] as const;

/** `?meeting=3` opens that meeting's detail directly (a shareable, reloadable address). */
function meetingFromUrl(): string | null {
  try { return new URLSearchParams(window.location.search).get("meeting"); } catch { return null; }
}

/** `embedded`: shown as a Workbench tab: no page navigation column, fills its tab, leaves the address bar alone. */
export function MeetingsHub({ embedded = false }: { embedded?: boolean } = {}) {
  const meetings = useLiveMeetings();
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);                              // the selected meeting's detail view
  const [info, setInfo] = useState<Record<string, Info>>({});
  const [kinds, setKinds] = useState<Record<string, MeetingKind | null>>({});
  const [focus, setFocus] = useState<LineFocus | null>(null);           // a line a chat citation asked to show
  const requested = useRef(new Set<string>());
  const wanted = useRef<string | null>(meetingFromUrl());

  const rows = useMemo(() => {
    const seen = new Set<string>();
    return meetings
      .filter((m) => m?.id && !seen.has(m.id) && (seen.add(m.id), true))
      .filter((m) => !m.artifacts_deleted)
      .sort((a, b) => (Date.parse(atOf(b) ?? "") || 0) - (Date.parse(atOf(a) ?? "") || 0));
  }, [meetings]);

  // The stored title (calendar, planned or generated) beats the default "Google Meet call" label.
  const titles = usePostprocessTitles(rows.slice(0, 100).map((m) => m.id));
  const titleOf = (m: MeetingMock) => displayTitle(m, titles[m.id]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? rows.filter((m) => displayTitle(m, titles[m.id]).toLowerCase().includes(q)) : rows;
  }, [rows, query, titles]);

  // Live · Upcoming · Recorded: the same split the Terminal's own list used (railSections), over what the search kept.
  const sections = useMemo(() => railSections(shown), [shown]);
  const selected = rows.find((m) => m.id === selectedId) ?? null;
  useEffect(() => {
    if (wanted.current) {                                               // a deep link wins, once it can be resolved
      const m = rows.find((r) => r.id === wanted.current);
      if (m) { setSelectedId(m.id); setOpen(meetingPhase(m) === "post"); wanted.current = null; }
      return;
    }
    if (!selectedId && rows.length) setSelectedId(rows[0].id);
  }, [rows, selectedId]);

  // keep the address in step with what is open
  useEffect(() => {
    if (embedded) return; // a tab does not own the address bar
    try { window.history.replaceState(null, "", open && selectedId ? `?meeting=${encodeURIComponent(selectedId)}` : window.location.pathname); } catch { /* an address bar we cannot touch */ }
  }, [open, selectedId, embedded]);

  // Participants and the activity bars come from each meeting's transcript, read one at a time.
  const previewIds = rows.slice(0, MAX_PREVIEWED).map((m) => m.id).join(",");
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      for (const id of previewIds.split(",").filter(Boolean)) {
        if (cancelled) return;
        if (requested.current.has(id)) continue;
        requested.current.add(id);
        const t = await fetchDurableTranscript(id);
        if (cancelled) { requested.current.delete(id); return; }
        const spoke = new Map<string, number>();
        for (const l of t.lines) spoke.set(l.speaker, (spoke.get(l.speaker) ?? 0) + 1);
        const speakers = [...spoke.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
        setInfo((prev) => ({ ...prev, [id]: { activity: speechActivity(t.lines), speakers, lines: t.lines.length } }));
      }
    })();
    return () => { cancelled = true; };
  }, [previewIds]);

  const override = (m: MeetingMock): MeetingKind | null => (m.id in kinds ? kinds[m.id] : readKind(m.id));
  const kindOf = (m: MeetingMock): MeetingKind => override(m) ?? guessKind(titleOf(m));
  const setKind = (m: MeetingMock, value: string) => {
    const next = KINDS.some((k) => k.id === value) ? (value as MeetingKind) : null;
    writeKind(m.id, next);
    setKinds((k) => ({ ...k, [m.id]: next }));
  };

  // The detail (timed lines, speakers, recording) of the selected meeting. Owner only; only a finished meeting has
  // one. It serves the detail view AND the chat, which needs the lines to resolve the times it cites.
  const finished = !!selected && meetingPhase(selected) === "post" && selected.status !== "live";
  const view = useMeetingDetail(selectedId, finished);
  const lines = view.detail?.lines ?? [];

  let chatReason: string | null = null;
  if (!selected) chatReason = "Select a meeting to open its chat.";
  else if (!finished) chatReason = "The chat opens once the meeting has finished.";
  else if (view.state === "forbidden") chatReason = "Only the meeting's owner can use this chat.";
  else if (view.state === "error") chatReason = view.error || "The meeting could not be loaded.";
  else if (view.state !== "ready") chatReason = "Loading the meeting…";
  else if (!lines.length) chatReason = "This meeting has no transcript, so there is nothing to ask about.";
  const chatOn = chatReason === null;

  const cite = (line: number) => { setOpen(true); setFocus({ line, nonce: Date.now() }); };
  const selInfo = selected ? info[selected.id] : undefined;
  const meta = selected
    ? [dateLabel(atOf(selected)), timeLabel(atOf(selected)), durationLabel(runSeconds(selected, selInfo)), selected.platform].filter(Boolean).join(" · ")
    : "";

  return (
    <div className={embedded ? "hub hub-embedded" : "hub"}>
      {!embedded && (
        <nav className="hub-nav" aria-label="Main">
          <div className="hub-brand"><span className="hub-logo">V</span>Vexa Terminal</div>
          <a className="hub-link" href="/">Terminal</a>
          <span className="hub-link on" aria-current="page">Meetings</span>
        </nav>
      )}

      <section className="hub-main" aria-label={open ? "Meeting detail" : "Meetings"}>
        {open && selected ? (
          <MeetingDetail key={selected.id} meeting={selected} title={titleOf(selected)} meta={meta} view={view}
            focus={focus} onFocusDone={() => setFocus(null)} onBack={() => { setOpen(false); setFocus(null); }} />
        ) : (
          <>
            <div className="hub-top">
              <input className="hub-search" type="search" placeholder="Search meetings" value={query}
                onChange={(e) => setQuery(e.target.value)} aria-label="Search meetings" />
              <div>
                <span className="hub-count">{rows.length} meeting{rows.length === 1 ? "" : "s"}</span>
                <AddMeeting />
              </div>
            </div>
            <h1 className="hub-h1">Meetings</h1>
            {shown.length === 0 && <p className="hub-empty">{rows.length ? "No meeting matches that search." : "No meetings yet. Use + Add to send a bot into a call or plan one."}</p>}
            {SECTIONS.map(({ key, label, empty }) => {
              const list = sections[key];
              if (key === "live" && !list.length) return null;                 // no live meeting: no empty Live heading
              if (!list.length && query.trim()) return null;                   // a search shows only what matched
              return (
                <div key={key} className="hub-sec">
                  <h2 className="hub-h2">{label}<span className="hub-n">{list.length}</span></h2>
                  <ul className="hub-feed">
                    {!list.length && <li className="hub-empty">{empty}</li>}
                    {list.map((m) => {
                      const inf = info[m.id];
                      const upcoming = key === "upcoming";
                      const dur = upcoming ? "" : durationLabel(runSeconds(m, inf));
                      return (
                        <li key={m.id}>
                          <button type="button" className={`hub-row${m.id === selectedId ? " on" : ""}`}
                            onClick={() => { setSelectedId(m.id); setOpen(meetingPhase(m) === "post" && m.status !== "live"); setFocus(null); }}>
                            <div className="hub-row-text">
                              <span className="hub-title">{titleOf(m)}</span>
                              <span className="hub-meta">
                                {[dateLabel(atOf(m)), timeLabel(atOf(m)), dur].filter(Boolean).join(" · ")}
                                {m.status === "live" && <b className="hub-live">live</b>}
                                {upcoming && <b className="hub-sched">scheduled</b>}
                              </span>
                            </div>
                            {!upcoming && <Avatars names={inf?.speakers ?? []} />}
                            {!upcoming && <Wave bars={inf?.activity?.bars} />}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </>
        )}
      </section>

      <aside className="hub-copilot" aria-label="Meeting chat">
        {!selected ? (
          <p className="hub-empty">Select a meeting to open its chat.</p>
        ) : (
          <>
            <header className="hub-cp-head">
              <span className="hub-ai" aria-hidden="true">AI</span>
              <div className="hub-cp-title">
                <strong>Meeting AI Copilot</strong>
                <span className="hub-cp-sub">{titleOf(selected)}</span>
              </div>
              <label className="hub-kind">
                <span>Type</span>
                <select value={override(selected) ?? "auto"} onChange={(e) => setKind(selected, e.target.value)} aria-label="Meeting type">
                  <option value="auto">Auto ({KINDS.find((k) => k.id === guessKind(titleOf(selected)))?.label})</option>
                  {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
                </select>
              </label>
            </header>
            {!open && <PostprocessCard key={`card-${selected.id}`} meetingId={selected.id} live={selected.status === "live"} />}
            <MeetingChat key={`chat-${selected.id}`} meetingId={selected.id} enabled={chatOn} reason={chatReason}
              kind={kindOf(selected)} lines={lines} onCite={cite} />
          </>
        )}
      </aside>
    </div>
  );
}
