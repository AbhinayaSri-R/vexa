/**
 * Pipeline stage log — one greppable line per event so a single utterance can be followed end to end:
 *   [PIPELINE] stage=<stage> src=bot id=<meeting> speaker=<who> chunk=<n> key=value ...
 * Stages (in order): speech_start · stream_received · pcm · flac · stt_send · stt_response ·
 * redis_write · notes · transcript. Never log audio, secrets or more than a short text preview.
 */
type Val = string | number | boolean | undefined | null;

export function pipelineLine(stage: string, id: string | number | undefined, fields: Record<string, Val> = {}): string {
  const parts = [`[PIPELINE] stage=${stage}`, 'src=bot', `id=${id ?? 'unknown'}`];
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null || v === '') continue;
    parts.push(`${k}=${typeof v === 'string' ? JSON.stringify(v) : v}`);
  }
  return parts.join(' ');
}

export function pipelineLog(stage: string, id: string | number | undefined, fields: Record<string, Val> = {}): void {
  console.log(pipelineLine(stage, id, fields));
}

/** Short, single-line text preview (<= 40 chars). */
export function preview(text: string, max = 40): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/**
 * Rate-limited frame meter: logs the first frame of each channel, then one aggregate line per
 * `everyMs`. High-rate audio callbacks call `observe` — it never logs per frame.
 */
export function makeFrameMeter(
  stage: 'stream_received' | 'pcm',
  id: () => string | number | undefined,
  everyMs = 1000,
  now: () => number = Date.now,
) {
  const state = new Map<number, { frames: number; samples: number; since: number; total: number; announced: boolean }>();
  return (channel: number, samples: number, speaker?: string, sampleRate = 16000): void => {
    let s = state.get(channel);
    const t = now();
    if (!s) { s = { frames: 0, samples: 0, since: t, total: 0, announced: false }; state.set(channel, s); }
    s.frames++; s.samples += samples; s.total++;
    if (!s.announced) {
      s.announced = true;
      if (stage === 'stream_received') pipelineLog('speech_start', id(), { speaker, channel });
      pipelineLog(stage, id(), { speaker, channel, chunk: s.total, samples, bytes: samples * 4, sampleRate, first: true });
      s.since = t; s.frames = 0; s.samples = 0;
      return;
    }
    if (t - s.since >= everyMs) {
      pipelineLog(stage, id(), {
        speaker, channel, chunk: s.total, frames: s.frames, samples: s.samples, bytes: s.samples * 4,
        sampleRate, windowMs: t - s.since,
      });
      s.since = t; s.frames = 0; s.samples = 0;
    }
  };
}
