"use client";
/** The recording's player for the detail view: the Terminal's own RecordingPlayer (play/pause, time, scrubber)
 *  with the speed control switched on. No recording, no player: a plain message instead of a broken control. */
import { useState } from "react";
import { RecordingPlayer } from "../RecordingPlayer";
import { SPEEDS, type DetailAudio } from "./detailModel";

export function AudioBar({ meetingId, audio }: { meetingId: string; audio: DetailAudio | null }) {
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  if (!audio) return <p className="hub-audio-none">No audio recording for this meeting.</p>;
  return (
    <div className="hub-audio">
      <RecordingPlayer key={`${audio.recording_id}/${audio.media_file_id}/${retry}`} meetingId={meetingId} speeds={SPEEDS}
        duration={audio.duration_s} hint={audio.origin_exact ? undefined : "older recording: times are approximate"}
        src={`/api/recordings/${audio.recording_id}/media/${audio.media_file_id}/raw?type=audio`}
        onError={() => setError(true)} />
      {!audio.origin_exact && <p className="hub-dim">This is an older recording without its own start time, so line times may be a few seconds off.</p>}
      {error && (
        <p className="hub-err" role="alert">
          The audio could not be played.{" "}
          <button type="button" className="hub-sum-redo" onClick={() => { setError(false); setRetry((n) => n + 1); }}>Retry</button>
        </p>
      )}
    </div>
  );
}
