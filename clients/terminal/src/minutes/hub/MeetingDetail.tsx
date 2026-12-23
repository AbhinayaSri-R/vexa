"use client";
/** The meeting detail view: the recording's player, then six sections: Summary, Key points, Action items (a
 *  checklist whose ticks are saved), Outcomes, Follow-up, and the Transcript (with the speakers, renamable).
 *
 *  The sections draw the stored post-meeting result; the transcript and the recording come from the meeting worker.
 *  OWNER ONLY: for anyone else the server answers 404 and this shows a plain message. A meeting with no transcript
 *  or no recording says so, and a missing recording means no player at all, not a broken one. */
import { useEffect, useState } from "react";
import type { MeetingMock } from "../../surfaces/meetingModel";
import { usePostprocess } from "../../surfaces/postprocess";
import { seekMeeting, useMeetingPlayback } from "../meetingPlayback";
import { AudioBar } from "./AudioBar";
import { canSeek, seekTarget } from "./detailModel";
import { ActionItemRow, Section, ppStatusNote } from "./PostprocessCard";
import { SpeakerList } from "./SpeakerList";
import { TranscriptView, type LineFocus } from "./TranscriptView";
import type { DetailView } from "./useMeeting";

type Tab = "summary" | "keypoints" | "actions" | "outcomes" | "followup" | "transcript";
const TABS: { id: Tab; label: string }[] = [
  { id: "summary", label: "Summary" }, { id: "keypoints", label: "Key points" }, { id: "actions", label: "Action items" },
  { id: "outcomes", label: "Outcomes" }, { id: "followup", label: "Follow-up" }, { id: "transcript", label: "Transcript" },
];

export function MeetingDetail({ meeting, title, meta, view, focus, onFocusDone, onBack }: {
  meeting: MeetingMock; title: string; meta: string; view: DetailView;
  focus: LineFocus | null; onFocusDone: () => void; onBack: () => void;
}) {
  const [tab, setTab] = useState<Tab>("summary");
  const [flash, setFlash] = useState<LineFocus | null>(null);
  const live = meeting.status === "live";
  const { pp, error: ppError, busy, tick, retry } = usePostprocess(meeting.id, live);
  const pb = useMeetingPlayback(meeting.id);
  const ready = view.state === "ready" && view.detail;
  const audio = ready ? view.detail!.audio : null;

  // A citation was clicked in the chat: show the transcript at that line, and play from there if the recording
  // can reach it. The seek waits for the player to have registered itself.
  useEffect(() => {
    if (!focus || !ready) return;
    const ln = view.detail!.lines[focus.line];
    setTab("transcript");
    setFlash(focus);
    if (!ln || !audio || !canSeek(audio, ln.t)) { onFocusDone(); return; }
    if (pb.available) { seekMeeting(meeting.id, seekTarget(ln.t)); onFocusDone(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, ready, pb.available]);
  useEffect(() => {
    if (!flash) return;
    const t = window.setTimeout(() => setFlash(null), 2600);
    return () => window.clearTimeout(t);
  }, [flash]);

  let body: React.ReactNode;
  if (live) body = <p className="hub-dim">This meeting is in progress. Its audio, transcript and summary appear here once it ends.</p>;
  else if (view.state === "forbidden") body = <p className="hub-warn">This view is only available to the meeting&apos;s owner.</p>;
  else if (view.state === "error") body = <p className="hub-err">{view.error || "Could not load this meeting."}</p>;
  else if (!ready) body = <p className="hub-dim">Loading the meeting…</p>;
  else {
    const note = ppStatusNote(pp, false, ppError);
    const done = pp?.status === "done";
    const empty = (text: string) => <p className="hub-dim">{text}</p>;
    const section = (render: () => React.ReactNode) => note ?? render();
    body = (
      <>
        <AudioBar meetingId={meeting.id} audio={audio} />
        <div role="tablist" className="hub-tabs" aria-label="Meeting sections">
          {TABS.map((t) => (
            <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} className={`hub-tab${tab === t.id ? " on" : ""}`} onClick={() => setTab(t.id)}>
              {t.label}{t.id === "actions" && done && pp?.action_items ? ` (${pp.action_items.length})` : ""}
              {t.id === "transcript" ? ` (${view.detail!.lines.length})` : ""}
            </button>
          ))}
        </div>
        <div role="tabpanel" className="hub-panel">
          {tab === "summary" && section(() => (
            <>
              {pp?.summary ? <p className="hub-pp-summary">{pp.summary}</p> : empty("There is no summary.")}
              {pp?.message && <p className="hub-dim">{pp.message}</p>}
            </>
          ))}
          {tab === "keypoints" && section(() => (pp?.key_points?.length ? <ul className="hub-pp-bullets">{pp.key_points.map((k, i) => <li key={i}>{k}</li>)}</ul> : empty("No key points.")))}
          {tab === "actions" && section(() => (pp?.action_items?.length
            ? <ul className="hub-pp-list">{pp.action_items.map((it) => <ActionItemRow key={it.id} it={it} onTick={(d) => void tick(it.id, d)} />)}</ul>
            : empty("No action items were found in the transcript.")))}
          {tab === "outcomes" && section(() => (pp?.decisions?.length ? <ul className="hub-pp-bullets">{pp.decisions.map((d) => <li key={d.id}>{d.text}</li>)}</ul> : empty("No decisions were found in the transcript.")))}
          {tab === "followup" && section(() => (pp?.followup ? (
            <Section title="A follow-up meeting may be needed">
              <p className="hub-pp-text">{pp.followup.reason}</p>
              {!!pp.followup.agenda.length && <><h4>Suggested agenda</h4><ul className="hub-pp-bullets">{pp.followup.agenda.map((a, i) => <li key={i}>{a}</li>)}</ul></>}
              {pp.followup.timeframe && <p className="hub-dim">When, in the speakers&apos; words: <em>{pp.followup.timeframe}</em></p>}
            </Section>
          ) : empty("No follow-up meeting was suggested.")))}
          {tab === "transcript" && (
            <>
              <SpeakerList speakers={view.detail!.speakers} onRename={view.rename} />
              <TranscriptView meetingId={meeting.id} lines={view.detail!.lines} audio={audio} focus={flash} />
            </>
          )}
          {(done || pp?.status === "failed" || pp?.status === "skipped") && tab !== "transcript" && (
            <p className="hub-pp-redo"><button type="button" className="hub-sum-redo" disabled={busy} onClick={() => void retry()}>{pp?.status === "failed" ? "Try again" : "Regenerate"}</button></p>
          )}
          {ppError && pp && <p className="hub-err">{ppError}</p>}
        </div>
      </>
    );
  }

  return (
    <div className="hub-detail">
      <button type="button" className="hub-back" onClick={onBack}>← All meetings</button>
      <h1 className="hub-h1">{title}</h1>
      <p className="hub-sub">{meta}</p>
      {body}
    </div>
  );
}
