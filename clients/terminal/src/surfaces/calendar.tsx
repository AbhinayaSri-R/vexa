"use client";
/** Calendar — the scheduled meetings, by day. A left-rail item whose center tab lists everything
 *  Upcoming (calendar imports and hand-planned rows alike) grouped Today / Tomorrow / date, soonest
 *  first, and holds the calendar CONNECTIONS (secret ICS feeds) beneath it.
 *
 *  It reads the SAME store the Meetings hub and the rail read (`useLiveMeetings`) and groups with the
 *  same `railSections`, so a row moves Upcoming → Live → Recorded here exactly when it does there.
 *  A Zoom, Teams or Meet event shows up when its calendar event carries the join link. */
import { useCallback, useEffect, useState } from "react";
import { presentError } from "../data/apiClient";
import { getCalendarSyncStatus, listCalendars, syncCalendar, type CalendarConnection, type CalendarSyncStamp } from "./plannedApi";
import { useService } from "../platform";
import { LayoutServiceId, type TabDescriptor } from "../platform/layout";
import { registerList, registerTab } from "../contributions";
import { Icon } from "../ui-kit";
import { refreshMeetings, useLiveMeetings, useLiveMeetingsLoaded } from "./liveMeetings";
import { platformMark, railSections } from "./railSections";
import { meetingTab, PlatformBadge } from "./meeting";
import { CalendarConnectionsPanel, syncLine } from "./calendarConnections";
import type { MeetingMock } from "./meetingModel";

const CALENDAR_TAB: TabDescriptor = { id: "calendar", title: "Calendar", kind: "calendar", params: {} };

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const DAY = 86_400_000;

/** "Today" · "Tomorrow" · "Fri, Nov 7" — judged on the reader's local calendar day. */
export function dayLabel(at: Date, now: Date = new Date()): string {
  const diff = Math.round((startOfDay(at) - startOfDay(now)) / DAY);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  return at.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(at.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

interface DayGroup { key: string; label: string; items: MeetingMock[] }

/** Upcoming rows → day groups, in the order given (already soonest first). Rows with no date go last. */
export function groupByDay(upcoming: readonly MeetingMock[], now: Date = new Date()): DayGroup[] {
  const groups: DayGroup[] = [];
  const byKey = new Map<string, DayGroup>();
  for (const m of upcoming) {
    const t = m.scheduled_at ? new Date(m.scheduled_at) : null;
    const valid = t && Number.isFinite(t.getTime());
    const key = valid ? String(startOfDay(t)) : "undated";
    let g = byKey.get(key);
    if (!g) { g = { key, label: valid ? dayLabel(t, now) : "No time set", items: [] }; byKey.set(key, g); groups.push(g); }
    g.items.push(m);
  }
  return groups.sort((a, b) => (a.key === "undated" ? 1 : b.key === "undated" ? -1 : Number(a.key) - Number(b.key)));
}

function CalendarRow({ m }: { m: MeetingMock }) {
  const layout = useService(LayoutServiceId);
  const p = platformMark(m.platform);
  const t = m.scheduled_at ? new Date(m.scheduled_at) : null;
  const time = t && Number.isFinite(t.getTime()) ? t.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "";
  const people = m.attendees?.length ?? 0;
  const open = () => layout.openTab(meetingTab(m));
  return (
    <div role="button" tabIndex={0} onClick={open} onKeyDown={(e) => { if (e.key === "Enter") open(); }}
      className="bd r-lg bg-2 pt-2 pr-3 pb-2 pl-3 mb-2" style={{ cursor: "pointer", display: "flex", alignItems: "center", gap: 12 }}>
      <span className="t-xs c-3 f-mono" style={{ width: 64, flex: "none" }}>{time || "—"}</span>
      <PlatformBadge platform={m.platform} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="t-sm c-1" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{m.title_custom || m.title}</div>
        <div className="t-xs c-3">{p.name}{people > 0 ? ` · ${people} invited` : ""}{m.auto_join === false ? " · bot won’t auto-join" : ""}</div>
      </div>
    </div>
  );
}

/** Sync state of every connected calendar, shown AT THE TOP so an empty list says why: never synced,
 *  a feed error, or "synced, nothing in the next 14 days". Syncs each enabled calendar once when the
 *  page opens (the backend does not sync on connect) and re-reads the meetings list afterwards. */
function SyncStrip() {
  const [rows, setRows] = useState<{ cal: CalendarConnection; stamp: CalendarSyncStamp }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = useCallback(async (force: boolean) => {
    setBusy(true); setErr(null);
    try {
      const cals = await listCalendars();
      const out = await Promise.all(cals.map(async (cal) => {
        let stamp: CalendarSyncStamp = {};
        try { stamp = await getCalendarSyncStatus(cal.id); } catch { /* unknown stamp = never synced */ }
        if (cal.enabled && cal.ics_url_set && (force || !stamp.last_sync)) {
          try { stamp = await syncCalendar(cal.id); }
          catch (e: unknown) { stamp = { last_error: presentError(e).headline }; }
        }
        return { cal, stamp };
      }));
      setRows(out);
      refreshMeetings();
    } catch (e: unknown) { setErr(presentError(e).headline); setRows([]); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { void run(false); }, [run]);
  return (
    <div className="mb-4" role="status">
      {err && <div role="alert" className="t-xs c-danger mb-1">⚠ {err}</div>}
      {rows?.length === 0 && !err && <div className="t-xs c-3 mb-1">No calendar connected yet — add one under Connected calendars.</div>}
      {rows?.map(({ cal, stamp }) => {
        const s = syncLine(stamp);
        return <div key={cal.id} className={`t-xs mb-1 ${s.ok ? "c-3" : "c-danger"}`}>{s.ok ? "" : "⚠ "}{cal.name}: {s.text}{!cal.enabled ? " · disabled" : ""}</div>;
      })}
      <button type="button" disabled={busy} onClick={() => void run(true)} className="vx-btn" data-variant="secondary">{busy ? "Syncing…" : "Sync now"}</button>
      <span className="t-xs c-3"> Meetings in the next 14 days are imported.</span>
    </div>
  );
}

function CalendarView() {
  const meetings = useLiveMeetings();
  const loaded = useLiveMeetingsLoaded();
  const [showConnections, setShowConnections] = useState(false);
  const { upcoming } = railSections(meetings);
  const groups = groupByDay(upcoming);
  return (
    <div className="bg-0" style={{ height: "100%", overflowY: "auto" }}>
      <div className="mt-0 mr-auto mb-0 ml-auto p-6" style={{ maxWidth: 760 }}>
        <div className="t-lg c-1 fw-500 mb-1">Calendar</div>
        <div className="t-sm c-3 mb-5">Your scheduled meetings. Connect a calendar and its Meet, Zoom and Teams meetings appear here by themselves.</div>

        <SyncStrip />
        {!loaded && meetings.length === 0 && <div role="status" className="t-sm c-3">Loading meetings…</div>}
        {loaded && groups.length === 0 && (
          <div className="t-sm c-3 mb-4">Nothing scheduled. Connect a calendar below, or plan a meeting from the Meetings hub.</div>
        )}
        {groups.map((g) => (
          <section key={g.key} className="mb-4" aria-label={g.label}>
            <div className="t-xs c-3 fw-600 mb-2">{g.label} <span className="fw-400">{g.items.length}</span></div>
            {g.items.map((m) => <CalendarRow key={m.id} m={m} />)}
          </section>
        ))}

        <div className="mt-5 pt-3 bd-t">
          <button type="button" onClick={() => setShowConnections((v) => !v)} aria-expanded={showConnections}
            className="bg-none bd-none c-2 t-sm p-0" style={{ cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}>
            <Icon name="chevR" size={12} style={{ transform: showConnections ? "rotate(90deg)" : "none" }} />
            Connected calendars
          </button>
          {showConnections && <div className="mt-3"><CalendarConnectionsPanel /></div>}
        </div>
      </div>
    </div>
  );
}

function CalendarLeft() {
  const layout = useService(LayoutServiceId);
  return (
    <div className="p-2">
      <button onClick={() => layout.openTab(CALENDAR_TAB)} className="bg-none bd-none pt-2 pr-2 pb-2 pl-2 t-xs c-3 lh-snug"
        style={{ display: "block", width: "100%", textAlign: "left", cursor: "pointer" }}>
        Your scheduled meetings, by day, and the calendars they come from →
      </button>
    </div>
  );
}

registerList({ id: "calendar", label: "Calendar", icon: "cal", order: 25, component: CalendarLeft, centerTab: CALENDAR_TAB });
registerTab("calendar", CalendarView);
