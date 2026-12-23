/**
 * Pipeline stage log — one greppable line per pipeline event:
 *   [PIPELINE] stage=<stage> src=ext id=<session> chunk=<n> key=value ...
 * Stages (in order): speech_start, stream_received, pcm, flac, stt_send, stt_response,
 * redis_write, notes, transcript. Never carries audio, tokens or transcript text.
 *
 * Audio frames arrive many times a second, so a meter logs the FIRST frame of a stream and
 * then one aggregated line per `intervalMs` — never one line per frame.
 */

export interface StageMeter {
  /** Count one frame/chunk of `samples` samples (and optionally `bytes`). */
  tick(samples: number, bytes?: number): void;
}

const SRC = 'ext';

export function pipelineLine(stage: string, id: string | number, chunk: number, fields: Record<string, string | number | boolean> = {}): string {
  const kv = Object.entries(fields).map(([k, v]) => `${k}=${v}`).join(' ');
  return `[PIPELINE] stage=${stage} src=${SRC} id=${id} chunk=${chunk}${kv ? ' ' + kv : ''}`;
}

export function pipelineLog(stage: string, id: string | number, chunk: number, fields: Record<string, string | number | boolean> = {}): void {
  try { console.log(pipelineLine(stage, id, chunk, fields)); } catch { /* logging must never break capture */ }
}

/** Per-stage meter: first tick logs immediately, later ticks aggregate into one line per interval. */
export function createStageMeter(stage: string, id: () => string | number, fields: () => Record<string, string | number | boolean> = () => ({}), intervalMs = 1000): StageMeter {
  let chunk = 0, accFrames = 0, accSamples = 0, accBytes = 0, lastAt = 0;
  return {
    tick(samples, bytes = 0) {
      chunk++; accFrames++; accSamples += samples; accBytes += bytes;
      const t = Date.now();
      if (chunk > 1 && t - lastAt < intervalMs) return;
      pipelineLog(stage, id(), chunk, { frames: accFrames, samples: accSamples, ...(accBytes ? { bytes: accBytes } : {}), ...fields() });
      lastAt = t; accFrames = 0; accSamples = 0; accBytes = 0;
    },
  };
}
