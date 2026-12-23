-- meeting_postprocess: the automatic post-meeting result, one row per meeting.
--
-- Created by this service's own startup (CREATE ... IF NOT EXISTS, additive, safe to run on every boot).
-- admin-api owns the shared schema and converges it additively without dropping tables it does not know,
-- so this table sits beside it and touches nothing of admin-api's or meeting-api's.
--
-- Nothing here is the transcript: the worker READS `transcriptions` and never writes it.

CREATE TABLE IF NOT EXISTS meeting_postprocess (
    meeting_id        integer     PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
    user_id           integer     NOT NULL,

    -- pending     queued, or asked to run again
    -- processing  claimed by a worker; `locked_until` is the lease, so a crashed worker's row is retaken
    -- done        result below is complete and validated
    -- failed      gave up for now (see `message`); `next_attempt_at` set = will retry, NULL = manual retry only
    -- skipped     nothing worth summarising (empty or very short transcript); `message` says why
    status            text        NOT NULL CHECK (status IN ('pending', 'processing', 'done', 'failed', 'skipped')),
    attempts          integer     NOT NULL DEFAULT 0,
    next_attempt_at   timestamptz,
    locked_until      timestamptz,

    -- how many transcript rows the result was made from: a late-arriving row changes the count and
    -- queues a fresh run, so the result never silently goes stale
    transcript_lines  integer,

    -- the calendar's title, or a planned meeting's own title, wins over a generated one
    title             text,
    title_source      text        CHECK (title_source IN ('calendar', 'planned', 'generated')),

    summary           text,
    key_points        jsonb       NOT NULL DEFAULT '[]'::jsonb,   -- ["text", ...]
    -- [{"id":"a1","text":"…","owner":"Name"|null,"due":"words from the transcript"|null,"evidence":"verbatim quote","done":false}]
    action_items      jsonb       NOT NULL DEFAULT '[]'::jsonb,
    -- [{"id":"d1","text":"…","evidence":"verbatim quote"}]
    decisions         jsonb       NOT NULL DEFAULT '[]'::jsonb,
    -- {"reason":"…","agenda":["…"],"timeframe":"words from the transcript"|null}  or NULL
    followup          jsonb,

    model             text,                       -- the model name the provider answered with
    message           text,                       -- a short human-readable reason; never transcript or summary text
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    started_at        timestamptz,
    finished_at       timestamptz
);

CREATE INDEX IF NOT EXISTS ix_meeting_postprocess_queue ON meeting_postprocess (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS ix_meeting_postprocess_user  ON meeting_postprocess (user_id);

-- The speaker names the result was made with (a hash). A rename changes it, so the worker sees the result is
-- stale and makes it again with the new names, the same way a changed transcript count does.
ALTER TABLE meeting_postprocess ADD COLUMN IF NOT EXISTS names_hash text;
-- rows made before this column existed used the original names: the hash of "no aliases"
UPDATE meeting_postprocess SET names_hash = md5('') WHERE names_hash IS NULL AND status IN ('done', 'skipped');

-- meeting_speaker_alias: a DISPLAY-ONLY name for a speaker in one meeting. The transcript rows are never
-- rewritten; every reader (the detail view, the worker's summary, the chat) maps `original` -> `display`
-- when it reads. Deleting the row restores the original name. Two originals may share one display name.
-- `original` is the transcript's own speaker label; '' stands for a line with no speaker.
CREATE TABLE IF NOT EXISTS meeting_speaker_alias (
    meeting_id  integer     NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    original    text        NOT NULL,
    display     text        NOT NULL CHECK (btrim(display) <> '' AND length(display) <= 80),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (meeting_id, original)
);

-- meeting_chat_message: the per-meeting chat. One conversation per meeting (only the owner can chat), kept
-- in order by `id`. The assistant's message is stored only when its answer completed.
CREATE TABLE IF NOT EXISTS meeting_chat_message (
    id          bigserial   PRIMARY KEY,
    meeting_id  integer     NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    user_id     integer     NOT NULL,
    role        text        NOT NULL CHECK (role IN ('user', 'assistant')),
    content     text        NOT NULL,
    model       text,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_meeting_chat_message_meeting ON meeting_chat_message (meeting_id, id);
