"use client";
/** The meeting's speakers, with a display-only rename. The transcript is never rewritten: a rename is a name
 *  shown in its place, kept in its own table, and every line of that speaker follows it. */
import { useState } from "react";
import type { DetailSpeaker } from "./detailModel";

export function SpeakerList({ speakers, onRename }: {
  speakers: DetailSpeaker[]; onRename: (original: string, display: string | null) => Promise<string | null>;
}) {
  const [editing, setEditing] = useState<string | null>(null);     // the speaker's stored label
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!speakers.length) return null;

  const save = async (original: string, display: string | null) => {
    setBusy(true); setError(null);
    const err = await onRename(original, display);
    setBusy(false);
    if (err) setError(err); else setEditing(null);
  };

  return (
    <section className="hub-spk" aria-label="Speakers">
      <h4>Speakers</h4>
      <ul>
        {speakers.map((sp) => {
          const renamed = sp.display !== (sp.original || "Speaker");
          return (
            <li key={sp.original}>
              {editing === sp.original ? (
                <form className="hub-spk-edit" onSubmit={(e) => { e.preventDefault(); void save(sp.original, draft.trim() || null); }}>
                  <input autoFocus value={draft} maxLength={80} aria-label={`New name for ${sp.display}`} onChange={(e) => setDraft(e.target.value)} />
                  <button type="submit" disabled={busy}>Save</button>
                  <button type="button" disabled={busy} onClick={() => { setEditing(null); setError(null); }}>Cancel</button>
                </form>
              ) : (
                <>
                  <span className="hub-spk-name">{sp.display}</span>
                  {renamed && <em className="hub-spk-orig" title="The name in the transcript">was {sp.original || "no name"}</em>}
                  <span className="hub-spk-n">{sp.lines} line{sp.lines === 1 ? "" : "s"}</span>
                  <button type="button" className="hub-spk-btn" onClick={() => { setEditing(sp.original); setDraft(sp.display); setError(null); }}>Rename</button>
                  {renamed && <button type="button" className="hub-spk-btn" disabled={busy} onClick={() => void save(sp.original, null)}>Reset</button>}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p className="hub-err" role="alert">{error}</p>}
    </section>
  );
}
