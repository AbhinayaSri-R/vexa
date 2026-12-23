# eval/wer — offline WER / CER against a human reference

Scores a meeting's **stored transcript** against text you typed from listening to the audio, for one time range.
Offline and read-only: it does not call any speech or language model and writes nothing to the database.

| File | Role |
|---|---|
| `wer_eval.py` | the tool (normalisation, reference parser, scoring with `jiwer`, diff, report) |
| `requirements.txt` | `jiwer` |
| `tests/` | the pure rules and a few scored examples |

## Run it

```bash
python -m venv .venv && .venv/Scripts/pip install -r requirements.txt    # once (Git Bash on Windows)
.venv/Scripts/python wer_eval.py --meeting 3 --reference ref.txt --start 1:19 --end 3:00
```

`--meeting` reads the timed lines the detail page uses, by running a tiny request **inside** the postprocess
container (default `vexa-v012-postprocess-1`, change with `--container`), so the service token never leaves it.
The stack must be up. Instead of that you can pass `--detail-file saved.json` (a saved `GET /detail/{id}`).

Useful options: `--map "Asha R.=Asha"` (a reference label that differs from the transcript's name; repeatable) ·
`--max-diff 10` (how many differences to print per block; `0` prints none) · `--json out.json` (the numbers only).

Python must run with a UTF-8 console for Telugu/Hindi output: `PYTHONIOENCODING=utf-8`.

## The range

`--start` / `--end` are **player times** (mm:ss, or h:mm:ss, or seconds) — what the audio bar shows. A transcript
line is included when it **starts** inside `[start, end)`; lines are never cut. So type the reference for the
lines that begin in that window (a line starting just before `--start` and running into it is left out). Open the
detail page to see the times.

## Reference file format

Plain UTF-8 text.

```
# lines starting with # and blank lines are ignored
Asha: Hello everyone, let us start the review.
Ravi: Sure, the build is green today
and it passed the tests.
```

- **Labelled:** `Name: words` per turn. A line without a label continues the previous speaker. The name is matched
  (ignoring case) to a speaker's **current display name** or to the transcript's original label (`Speaker 1`).
  Labels that match nobody are listed, so you can add `--map`. A file counts as labelled when at least half its lines
  look like `Name: ...`.
- **Unlabelled:** just the words; you get the overall score only.
- Punctuation, capitalisation and spacing do not matter; spelling does.

## What it computes

Both texts are normalised, then scored with `jiwer`:

- **Normalisation:** Unicode NFC (a Hindi nukta typed as one or two code points compares equal); zero-width joiners
  removed; case-folded; Telugu/Devanagari digits turned into `0-9`; punctuation and symbols (including the Hindi
  danda `।`) dropped; **combining marks kept**, since they carry the vowels. It does not guess spelling variants
  (anusvara vs chandrabindu, Hindi vs English numerals as words) — those count as errors.
- **WER** on whitespace-separated words, with **substitutions / deletions / insertions** and correct words.
- **CER** on Unicode characters (code points, so a Telugu syllable with vowel signs is several characters; compare CER
  across runs of the same script, not across scripts).
- **Diff:** one short line per run of errors, with 3 words of context: `before [ref >> heard] after`,
  `[-word]` a word the transcript missed, `[+word]` one it added.
- **Per speaker** when the reference has labels.

A WER above 100% is possible (many insertions); it usually means the range is wrong — check the start and the
origin note below.

## Things to know

- The times are the detail page's. For an older recording without `capture_started_at_ms` the tool prints a note that
  times are approximate.
- Output is short on purpose: metrics plus the error snippets, never the whole transcript. The reference file and any
  saved detail file are your data; keep them out of the repository.
- Nothing is committed by this tool.
