"use client";
/** The timed transcript: every line with its time and speaker, the line being spoken highlighted while the
 *  recording plays, and a click on a line seeking the audio there.
 *
 *  It reads the playback position from the same registry the recording player writes to
 *  (`useMeetingPlayback`) and seeks through it (`seekMeeting`), so it needs no reference to the player. */
import { useEffect, useRef } from "react";
import { seekMeeting, useMeetingPlayback } from "../meetingPlayback";
import { canSeek, currentLineIndex, fmtClock, seekTarget, type DetailAudio, type DetailLine } from "./detailModel";

export interface LineFocus { line: number; nonce: number }

export function TranscriptView({ meetingId, lines, audio, focus }: {
  meetingId: string; lines: DetailLine[]; audio: DetailAudio | null; focus: LineFocus | null;
}) {
  const pb = useMeetingPlayback(meetingId);
  const current = audio ? currentLineIndex(lines, pb.time) : -1;
  const els = useRef(new Map<number, HTMLElement>());
  const last = useRef(-1);

  // Follow the audio: when the spoken line changes while playing, bring it into view (unless already visible).
  useEffect(() => {
    if (current < 0 || current === last.current) return;
    last.current = current;
    if (pb.playing) els.current.get(current)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [current, pb.playing]);

  // A citation was clicked in the chat: bring that line into the middle of the view.
  useEffect(() => {
    if (focus) els.current.get(focus.line)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focus]);

  if (!lines.length) return <p className="hub-dim">No transcript was captured for this meeting, so there is nothing to read here.</p>;
  return (
    <>
      {!audio && <p className="hub-dim hub-tr-note">There is no audio recording for this meeting. Times are shown, but there is nothing to play.</p>}
      <ol className="hub-tr" aria-label="Transcript">
        {lines.map((ln) => {
          const seekable = canSeek(audio, ln.t);
          const flash = focus?.line === ln.i;
          return (
            <li key={ln.i} ref={(el) => { if (el) els.current.set(ln.i, el); else els.current.delete(ln.i); }}
              className={`hub-tr-line${ln.i === current ? " now" : ""}${flash ? " flash" : ""}`}
              aria-current={ln.i === current ? "true" : undefined}>
              <button type="button" className="hub-tr-time" disabled={!seekable}
                title={!audio ? "No recording to play" : seekable ? "Play from here" : "After the end of the recording"}
                onClick={() => seekMeeting(meetingId, seekTarget(ln.t))}>{fmtClock(ln.t)}</button>
              <span className="hub-tr-body">
                <b className="hub-tr-who">{ln.speaker}</b>
                <span className="hub-tr-text" onClick={() => { if (seekable) seekMeeting(meetingId, seekTarget(ln.t)); }}>{ln.text}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </>
  );
}
