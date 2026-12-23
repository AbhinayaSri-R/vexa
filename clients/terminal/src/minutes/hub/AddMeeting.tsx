"use client";
/** The one place to add a meeting: a "+ Add" button and its pop-up, with three ways in.
 *   Join now       paste a link and send the bot (the Terminal's own add-bot call) with the transcription language.
 *   Plan for later a title, a time and an optional link; the same call the "Plan a meeting" page ends in, so with a
 *                  link and a time the bot joins at the time.
 *   Import         a meeting exported from a Vexa deployment.
 *  Nothing is created until its button is pressed. */
import { useEffect, useRef, useState } from "react";
import { createPlannedMeeting } from "../../surfaces/plannedApi";
import { refreshMeetings } from "../../surfaces/liveMeetings";
import { presentError } from "../../data/apiClient";
import { AddBotForm } from "../../surfaces/AddBotForm";
import { ImportMeetingButton } from "../../surfaces/MeetingBundleActions";

/** `datetime-local` text (the person's own time zone) to an ISO instant, or null if it is not a valid time. */
export function toIso(local: string): string | null {
  if (!local) return null;
  const t = new Date(local);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
}

type Mode = "join" | "plan" | "import";

export function AddMeeting() {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("join");
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  const reset = () => { setTitle(""); setWhen(""); setLink(""); setErr(null); setDone(false); };
  const iso = toIso(when);
  const ready = (title.trim() !== "" || link.trim() !== "") && !busy;

  async function add() {
    if (!ready) return;
    if (when && !iso) { setErr("That is not a valid date and time."); return; }
    setBusy(true); setErr(null);
    try {
      await createPlannedMeeting({
        title: title.trim() || undefined,
        scheduled_at: iso ?? undefined,
        meeting_url: link.trim() || undefined,
      });
      refreshMeetings();
      reset(); setDone(true);
      window.setTimeout(() => { setOpen(false); setDone(false); }, 1200);
    } catch (e) {
      setErr(presentError(e).headline);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="hub-add" ref={box}>
      <button type="button" className="hub-add-btn" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => { setOpen((o) => !o); setDone(false); }}>+ Add</button>
      {open && (
        <div className="hub-add-pop" role="dialog" aria-label="Add a meeting">
          <div className="hub-add-tabs" role="tablist">
            {([["join", "Join now"], ["plan", "Plan for later"], ["import", "Import"]] as const).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={mode === id} className={mode === id ? "on" : ""}
                onClick={() => setMode(id)}>{label}</button>
            ))}
          </div>
          {mode === "join" && (
            <div className="hub-add-join">
              <AddBotForm onSent={() => window.setTimeout(() => setOpen(false), 1500)} />
            </div>
          )}
          {mode === "import" && (
            <div className="hub-add-join">
              <p className="hub-dim">Bring in a meeting exported from a Vexa deployment.</p>
              <ImportMeetingButton />
            </div>
          )}
          {mode === "plan" && (
            <form onSubmit={(e) => { e.preventDefault(); void add(); }}>
              <label>Title
                <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Weekly review" maxLength={120} autoFocus />
              </label>
              <label>When
                <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
              </label>
              <label>Meeting link <span className="hub-dim">(optional)</span>
                <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://meet.google.com/…" inputMode="url" />
              </label>
              {err && <p className="hub-err" role="alert">{err}</p>}
              {done && <p className="hub-hint" role="status">Added.</p>}
              <div className="hub-add-row">
                <button type="button" className="hub-ghost" onClick={() => { setOpen(false); reset(); }}>Cancel</button>
                <button type="submit" className="hub-add-go" disabled={!ready}>{busy ? "Adding…" : "Add"}</button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
