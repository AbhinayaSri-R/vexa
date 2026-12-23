/** Pipeline stage log — one greppable line per pipeline event:
 *    [PIPELINE] stage=<stage> src=terminal id=<session> chunk=<n> key=value ...
 *  Stages (in order): speech_start, stream_received, pcm, flac, stt_send, stt_response, redis_write,
 *  notes, transcript. Never carries audio, tokens or transcript text beyond a short preview.
 *
 *  Duplicated from clients/extension/src/pipeline-log.ts (the terminal image has no @vexa/* deps).
 *  Mic frames arrive ~15×/s, so a meter logs the FIRST frame and then one aggregated line per interval. */

export type PipelineFields = Record<string, string | number | boolean | undefined>;

export function pipelineLine(stage: string, id: string | number, chunk: number, fields: PipelineFields = {}): string {
  const kv = Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`).join(" ");
  return `[PIPELINE] stage=${stage} src=terminal id=${id} chunk=${chunk}${kv ? " " + kv : ""}`;
}

export function pipelineLog(stage: string, id: string | number, chunk: number, fields: PipelineFields = {}): void {
  try { console.log(pipelineLine(stage, id, chunk, fields)); } catch { /* logging must never break capture */ }
}

/** At most 40 chars of text, single line — the only transcript text a log line may carry. */
export const preview = (t: string): string => JSON.stringify(t.replace(/\s+/g, " ").trim().slice(0, 40));

export interface StageMeter { tick(samples: number, bytes?: number): void }

export function createStageMeter(stage: string, id: () => string | number, fields: () => PipelineFields = () => ({}), intervalMs = 1000): StageMeter {
  let chunk = 0, accFrames = 0, accSamples = 0, accBytes = 0, lastAt = 0;
  return {
    tick(samples, bytes = 0) {
      chunk++; accFrames++; accSamples += samples; accBytes += bytes;
      const t = Date.now();
      if (chunk > 1 && t - lastAt < intervalMs) return;
      pipelineLog(stage, id(), chunk, { frames: accFrames, samples: accSamples, bytes: accBytes || undefined, ...fields() });
      lastAt = t; accFrames = 0; accSamples = 0; accBytes = 0;
    },
  };
}
