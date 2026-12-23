"use client";
/** The chat that belongs to ONE meeting. Its history lives in the database (not in this browser), the answers come
 *  only from that meeting's transcript and notes, and a `[mm:ss]` an answer cites is a link to that moment: it
 *  jumps to the line and plays from there. A cited time that matches no real line is shown as plain text, never as
 *  a link to nowhere. */
import { useEffect, useRef, useState } from "react";
import { splitCitations, type DetailLine } from "./detailModel";
import { CHIPS, type MeetingKind } from "./meetingType";
import { useMeetingChat } from "./useMeeting";

function Answer({ text, lines, onCite }: { text: string; lines: DetailLine[]; onCite: (line: number) => void }) {
  return (
    <>
      {splitCitations(text, lines).map((p, i) =>
        p.kind === "text" ? <span key={i}>{p.text}</span>
          : p.line !== null
            ? <button key={i} type="button" className="hub-cite" title="Jump to this moment" onClick={() => onCite(p.line as number)}>{p.raw}</button>
            : <span key={i}>{p.raw}</span>)}
    </>
  );
}

export function MeetingChat({ meetingId, enabled, reason, kind, lines, onCite }: {
  meetingId: string | null;
  enabled: boolean;                       // a finished meeting with a transcript, and the owner is asking
  reason: string | null;                  // why it is not available, when it is not
  kind: MeetingKind;
  lines: DetailLine[];                    // the timed lines, to resolve citations
  onCite: (line: number) => void;
}) {
  const chat = useMeetingChat(meetingId, enabled);
  const [draft, setDraft] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const last = chat.messages.length ? chat.messages[chat.messages.length - 1].content.length : 0;
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [meetingId, chat.messages.length, last]);

  const send = async (q: string) => {
    const text = q.trim();
    if (!text || chat.busy) return;
    setDraft("");
    if (!(await chat.ask(text, kind))) setDraft(text);          // nothing was stored: give the question back
  };

  const off = !enabled || chat.forbidden;
  const message = chat.forbidden ? "Only the meeting's owner can use this chat." : reason;
  return (
    <>
      <div className="hub-thread">
        {off && message && <p className="hub-warn">{message}</p>}
        {!off && chat.loaded && chat.messages.length === 0 && (
          <p className="hub-hint">
            Ask anything about this meeting. I only see its transcript and notes, nothing from your other meetings,
            and I will say so when the answer is not there. Times like <span className="hub-cite-sample">[01:19]</span> jump to that moment.
          </p>
        )}
        {!off && !chat.loaded && <p className="hub-dim">Loading the conversation…</p>}
        {chat.messages.map((m, i) => (
          <div key={m.id ?? `l${i}`} className={`hub-msg ${m.role}`}>
            {m.role === "assistant"
              ? (m.content ? <Answer text={m.content} lines={lines} onCite={onCite} /> : (chat.busy && i === chat.messages.length - 1 ? <span className="hub-dots">Thinking…</span> : null))
              : m.content}
          </div>
        ))}
        {chat.error && <p className="hub-err">{chat.error}</p>}
        <div ref={end} />
      </div>

      <div className="hub-chips">
        {CHIPS[kind].map((c) => (
          <button key={c.label} type="button" className="hub-chip" disabled={off || chat.busy} onClick={() => void send(c.prompt)}>{c.label}</button>
        ))}
      </div>
      <form className="hub-compose" onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
        <textarea value={draft} rows={2} maxLength={2000} placeholder="Ask about this meeting…" aria-label="Ask about this meeting" disabled={off}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(draft); } }} />
        <button type="submit" disabled={off || chat.busy || !draft.trim()} aria-label="Send">Send</button>
      </form>
    </>
  );
}
