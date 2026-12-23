"use client";
/** The stored post-meeting result for one meeting: summary, key points, action items (a checklist whose
 *  ticks are saved), decisions and a follow-up suggestion.
 *
 *  Everything shown was made by the worker from the transcript and checked against it. Nothing is generated
 *  here: this only reads `/api/meeting-postprocess`. The pieces are exported so the detail view's tabs draw
 *  the same rows, the same checklist and the same status messages as the compact card. */
import { usePostprocess, type ActionItem, type Postprocess } from "../../surfaces/postprocess";

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="hub-pp-sec"><h4>{title}</h4>{children}</section>;
}

/** One checklist row: the box, the text, and who and when only if the transcript named them. */
export function ActionItemRow({ it, onTick }: { it: ActionItem; onTick: (done: boolean) => void }) {
  return (
    <li className={`hub-pp-item${it.done ? " done" : ""}`}>
      <label>
        <input type="checkbox" checked={it.done} onChange={(e) => onTick(e.target.checked)} />
        <span className="hub-pp-text">{it.text}</span>
      </label>
      {(it.owner || it.due) && (
        <span className="hub-pp-meta">
          {it.owner && <b title="Named in the transcript">{it.owner}</b>}
          {it.due && <em title="The speakers' own words">{it.due}</em>}
        </span>
      )}
    </li>
  );
}

/** What to say while there is no finished result: still being made, nothing to summarise, failed, not yet queued.
 *  null when the result is done (the caller draws it). */
export function ppStatusNote(pp: Postprocess | null, live: boolean, error: string | null): React.ReactNode {
  const status = pp?.status ?? null;
  if (live) return <p className="hub-dim">Written automatically once the meeting ends.</p>;
  if (status === null) return error ? <p className="hub-err">{error}</p> : <p className="hub-dim">Loading…</p>;
  if (status === "none") return <p className="hub-dim">Queued shortly after the meeting ends; this fills in by itself.</p>;
  if (status === "pending" || status === "processing") return <p className="hub-dim">Writing the summary…</p>;
  if (status === "skipped") return <p className="hub-dim">{pp?.message || "Nothing to summarise."}</p>;
  if (status === "failed") return <p className="hub-err">{pp?.message || "The summary could not be made."}</p>;
  return null;
}

export function PostprocessCard({ meetingId, live }: { meetingId: string; live: boolean }) {
  const { pp, error, busy, tick, retry } = usePostprocess(meetingId, live);
  const status = pp?.status ?? null;
  const canRetry = status === "done" || status === "failed" || status === "skipped";
  const note = ppStatusNote(pp, live, error);

  const body = note ?? (
    <>
      {pp?.summary && <p className="hub-pp-summary">{pp.summary}</p>}
      {!!pp?.key_points?.length && (
        <Section title="Key points"><ul>{pp.key_points.map((k, i) => <li key={i}>{k}</li>)}</ul></Section>
      )}
      <Section title="Action items">
        {pp?.action_items?.length
          ? <ul className="hub-pp-list">{pp.action_items.map((it) => <ActionItemRow key={it.id} it={it} onTick={(d) => void tick(it.id, d)} />)}</ul>
          : <p className="hub-dim">None found in the transcript.</p>}
      </Section>
      {!!pp?.decisions?.length && (
        <Section title="Decisions"><ul>{pp.decisions.map((d) => <li key={d.id}>{d.text}</li>)}</ul></Section>
      )}
      {pp?.followup && (
        <Section title="Follow-up suggested">
          <p className="hub-pp-text">{pp.followup.reason}</p>
          {!!pp.followup.agenda.length && <ul>{pp.followup.agenda.map((a, i) => <li key={i}>{a}</li>)}</ul>}
          {pp.followup.timeframe && <p className="hub-dim">When: <em>{pp.followup.timeframe}</em></p>}
        </Section>
      )}
      {pp?.message && <p className="hub-dim">{pp.message}</p>}
    </>
  );

  return (
    <div className="hub-summary hub-pp" aria-live="polite">
      <div className="hub-sum-head">
        <strong>{pp?.title && status === "done" ? pp.title : "Summary"}</strong>
        {!live && canRetry && (
          <button type="button" className="hub-sum-redo" disabled={busy} onClick={() => void retry()}>
            {status === "failed" ? "Try again" : "Regenerate"}
          </button>
        )}
      </div>
      {body}
      {error && status !== null && <p className="hub-err">{error}</p>}
    </div>
  );
}
