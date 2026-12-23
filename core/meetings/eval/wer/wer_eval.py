#!/usr/bin/env python3
"""Offline WER / CER of a meeting's stored transcript against a human reference for one time range.

Reads only; writes nothing to the database. See README.md for the reference-file format and the commands.
Prints metrics and short word-level differences, never the whole transcript.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import unicodedata
import urllib.request
from dataclasses import dataclass

# ── time ──────────────────────────────────────────────────────────────────────────────────────────


def parse_time(text: str) -> float:
    """'79', '1:19' or '1:02:03' -> seconds."""
    parts = text.strip().split(":")
    if not 1 <= len(parts) <= 3 or not all(p.strip().replace(".", "", 1).isdigit() for p in parts):
        raise ValueError(f"not a time: {text!r} (use mm:ss, h:mm:ss or seconds)")
    secs = 0.0
    for p in parts:
        secs = secs * 60 + float(p)
    return secs


def fmt_time(seconds: float) -> str:
    s = int(seconds)
    return f"{s // 3600}:{s % 3600 // 60:02d}:{s % 60:02d}" if s >= 3600 else f"{s // 60:02d}:{s % 60:02d}"


# ── normalisation ─────────────────────────────────────────────────────────────────────────────────

# zero-width space/non-joiner/joiner, word joiner, BOM, soft hyphen
_INVISIBLE = dict.fromkeys(map(ord, "​‌‍⁠﻿­"))


def normalise(text: str) -> str:
    """Make two spellings of the same speech comparable, for Latin, Telugu and Hindi alike.

    NFC (so a Hindi nukta typed as one or two code points compares equal); drop zero-width characters, which
    keyboards insert inconsistently; casefold; native digits become ASCII digits; punctuation and symbols
    (including the Devanagari danda) become spaces; combining marks (Mn/Mc) are KEPT, since in Telugu and Hindi
    they carry the vowels. Whitespace collapses to single spaces.
    """
    text = unicodedata.normalize("NFC", text).translate(_INVISIBLE).casefold()
    out = []
    for ch in text:
        cat = unicodedata.category(ch)
        if cat == "Nd":
            out.append(str(unicodedata.digit(ch)))
        elif cat[0] in "PS":
            out.append(" ")
        else:
            out.append(ch)
    return re.sub(r"\s+", " ", "".join(out)).strip()


# ── reference file ────────────────────────────────────────────────────────────────────────────────

_LABEL = re.compile(r"^\s*([^\s:][^:\n]{0,39}?)\s*:\s*(.*)$")


def parse_reference(raw: str) -> list[tuple[str | None, str]]:
    """[(speaker or None, text)] in order. Blank lines and `#` comment lines are ignored.

    The file counts as labelled when at least half its text lines look like `Name: words`; then a line without a
    label continues the previous speaker's turn. Otherwise it is plain text and nothing is read as a label (so an
    ordinary "Note: ..." in plain text is not mistaken for a speaker).
    """
    lines = [ln for ln in raw.splitlines() if ln.strip() and not ln.lstrip().startswith("#")]
    if not lines:
        return []
    labelled = sum(1 for ln in lines if _LABEL.match(ln)) * 2 >= len(lines)
    if not labelled:
        return [(None, " ".join(ln.strip() for ln in lines))]
    turns: list[tuple[str | None, str]] = []
    for ln in lines:
        m = _LABEL.match(ln)
        if m:
            turns.append((m.group(1).strip(), m.group(2)))
        elif turns:
            turns[-1] = (turns[-1][0], turns[-1][1] + " " + ln.strip())
        else:
            turns.append((None, ln.strip()))
    return turns


# ── the stored transcript ─────────────────────────────────────────────────────────────────────────

_FETCH = (
    "import os,sys,urllib.request as u;"
    "r=u.Request('http://localhost:8110/detail/'+sys.argv[1],"
    "headers={'Authorization':'Bearer '+os.environ['POSTPROCESS_TOKEN']});"
    "sys.stdout.buffer.write(u.urlopen(r,timeout=30).read())"
)


def fetch_detail(meeting: int, *, container: str | None, base: str | None, token: str | None) -> dict:
    """The meeting's timed lines from the postprocess service (the same data the detail page shows).

    Default: ask inside the service's container, where the token already lives, so it never leaves it.
    """
    try:
        if base:
            req = urllib.request.Request(f"{base.rstrip('/')}/detail/{meeting}",
                                         headers={"Authorization": f"Bearer {token or ''}"})
            return json.load(urllib.request.urlopen(req, timeout=30))
        proc = subprocess.run(["docker", "exec", container, "python", "-c", _FETCH, str(meeting)],
                              capture_output=True, timeout=60)
        if proc.returncode != 0:
            raise RuntimeError("the container did not return the transcript "
                               "(is the stack up, and is the meeting id right?)")
        return json.loads(proc.stdout)
    except RuntimeError:
        raise
    except Exception as e:  # report the class only: a message could carry a URL or a body
        raise RuntimeError(f"could not read the transcript ({type(e).__name__})") from None


def select_lines(lines: list[dict], start: float, end: float) -> list[dict]:
    """Lines whose START falls in [start, end). A line is never cut in half."""
    return [ln for ln in lines if start <= float(ln["t"]) < end and (ln.get("text") or "").strip()]


# ── scoring ───────────────────────────────────────────────────────────────────────────────────────


@dataclass
class Score:
    ref_words: int
    wer: float
    cer: float
    substitutions: int
    deletions: int
    insertions: int
    hits: int
    char_sub: int
    char_del: int
    char_ins: int
    diff: list[str]


def score(reference: str, hypothesis: str, context: int = 3) -> Score:
    import jiwer  # imported here so the pure helpers (and their tests) need nothing installed

    ref, hyp = normalise(reference), normalise(hypothesis)
    if not ref:
        raise ValueError("the reference is empty after normalisation")
    w = jiwer.process_words(ref, hyp)
    c = jiwer.process_characters(ref, hyp)
    return Score(len(ref.split()), w.wer, c.cer, w.substitutions, w.deletions, w.insertions, w.hits,
                 c.substitutions, c.deletions, c.insertions,
                 word_diff(w.references[0], w.hypotheses[0], w.alignments[0], context))


def word_diff(ref: list[str], hyp: list[str], chunks, context: int = 3) -> list[str]:
    """One short line per run of errors: `before [ref >> hyp] after`; `-` marks a word the transcript missed,
    `+` one it added. Only the errors and `context` words either side are shown."""
    out = []
    for i, ch in enumerate(chunks):
        if ch.type == "equal":
            continue
        prev = chunks[i - 1] if i else None
        nxt = chunks[i + 1] if i + 1 < len(chunks) else None
        before = ref[max(prev.ref_end_idx - context, prev.ref_start_idx):prev.ref_end_idx] \
            if prev is not None and prev.type == "equal" else []
        after = ref[nxt.ref_start_idx:nxt.ref_start_idx + context] \
            if nxt is not None and nxt.type == "equal" else []
        r = " ".join(ref[ch.ref_start_idx:ch.ref_end_idx])
        h = " ".join(hyp[ch.hyp_start_idx:ch.hyp_end_idx])
        mark = {"substitute": f"[{r} >> {h}]", "delete": f"[-{r}]", "insert": f"[+{h}]"}[ch.type]
        out.append(" ".join(filter(None, [" ".join(before), mark, " ".join(after)])))
    return out


# ── per speaker ───────────────────────────────────────────────────────────────────────────────────


def speaker_pairs(turns, lines, mapping: dict[str, str]) -> tuple[dict[str, tuple[str, str]], list[str]]:
    """{speaker: (reference text, transcript text)} and the reference labels that match nobody."""
    names: dict[str, str] = {}
    for ln in lines:
        for n in (ln.get("speaker"), ln.get("original")):
            if n:
                names.setdefault(normalise(n), ln.get("speaker") or n)
    pairs: dict[str, list[list[str]]] = {}
    unmatched: list[str] = []
    for label, text in turns:
        key = normalise(mapping.get(label, label) if label else "")
        shown = names.get(key)
        if shown is None:
            if label and label not in unmatched:
                unmatched.append(label)
            continue
        pairs.setdefault(shown, [[], []])[0].append(text)
    for ln in lines:
        shown = ln.get("speaker") or ln.get("original")
        if shown in pairs:
            pairs[shown][1].append(ln["text"])
    return {k: (" ".join(v[0]), " ".join(v[1])) for k, v in pairs.items()}, unmatched


# ── report ────────────────────────────────────────────────────────────────────────────────────────


def render(title: str, s: Score, max_diff: int) -> str:
    rows = [title,
            f"  WER {s.wer:6.1%}   (reference words: {s.ref_words};  substitutions {s.substitutions}, "
            f"deletions {s.deletions}, insertions {s.insertions}, correct {s.hits})",
            f"  CER {s.cer:6.1%}   (characters: substitutions {s.char_sub}, deletions {s.char_del}, "
            f"insertions {s.char_ins})"]
    if max_diff and s.diff:
        rows.append(f"  differences ({min(len(s.diff), max_diff)} of {len(s.diff)}):")
        rows += [f"    {d}" for d in s.diff[:max_diff]]
    return "\n".join(rows)


def _num(s: Score) -> dict:
    return {k: v for k, v in s.__dict__.items() if k != "diff"}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--meeting", type=int, help="meeting id, read from the postprocess service")
    ap.add_argument("--detail-file", help="instead of --meeting: a saved GET /detail/{id} JSON")
    ap.add_argument("--reference", required=True, help="the human reference text file")
    ap.add_argument("--start", required=True, help="range start, mm:ss (as the player shows it)")
    ap.add_argument("--end", required=True, help="range end, mm:ss")
    ap.add_argument("--map", action="append", default=[], metavar="REF=NAME",
                    help="a reference label that differs from the transcript's speaker name (repeatable)")
    ap.add_argument("--container", default="vexa-v012-postprocess-1",
                    help="the service's container (the default way to fetch)")
    ap.add_argument("--base", help="postprocess URL if reachable directly; the token comes from $POSTPROCESS_TOKEN")
    ap.add_argument("--max-diff", type=int, default=25, help="most differences to print per block (0 = none)")
    ap.add_argument("--json", help="also write the numbers (no text) to this file")
    a = ap.parse_args(argv)

    if bool(a.meeting) == bool(a.detail_file):
        ap.error("give exactly one of --meeting or --detail-file")
    try:
        start, end = parse_time(a.start), parse_time(a.end)
        if end <= start:
            raise ValueError("--end must be after --start")
        mapping = dict(m.split("=", 1) for m in a.map)
    except ValueError as e:
        ap.error(str(e))
    try:
        if a.detail_file:
            with open(a.detail_file, encoding="utf-8") as f:
                detail = json.load(f)
        else:
            detail = fetch_detail(a.meeting, container=a.container, base=a.base,
                                  token=os.environ.get("POSTPROCESS_TOKEN"))
        with open(a.reference, encoding="utf-8-sig") as f:
            turns = parse_reference(f.read())
    except (RuntimeError, OSError, ValueError) as e:
        print(f"error: {type(e).__name__ if not isinstance(e, RuntimeError) else e}", file=sys.stderr)
        return 2

    lines = select_lines(detail.get("lines") or [], start, end)
    if not lines:
        print(f"error: the transcript has no lines starting between {fmt_time(start)} and {fmt_time(end)}",
              file=sys.stderr)
        return 2
    if not turns:
        print("error: the reference file has no text", file=sys.stderr)
        return 2
    ref_all = " ".join(t for _, t in turns)
    hyp_all = " ".join(ln["text"] for ln in lines)

    print(f"range {fmt_time(start)}-{fmt_time(end)}: {len(lines)} transcript lines "
          f"(first at {fmt_time(float(lines[0]['t']))}, last at {fmt_time(float(lines[-1]['t']))})")
    if detail.get("origin_source") not in (None, "capture_started_at_ms"):
        print(f"note: times are approximate for this meeting (origin: {detail.get('origin_source')}); "
              "a range read from the audio may not line up exactly")
    try:
        overall = score(ref_all, hyp_all)
    except ValueError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    print(render("OVERALL", overall, a.max_diff))

    result = {"meeting": a.meeting, "range": [start, end], "lines": len(lines),
              "overall": _num(overall), "speakers": {}}
    if any(label for label, _ in turns):
        pairs, unmatched = speaker_pairs(turns, lines, mapping)
        if unmatched:
            print("\nnote: reference labels matching no speaker (use --map REF=NAME): " + ", ".join(unmatched))
        for name, (r, h) in sorted(pairs.items()):
            try:
                s = score(r, h)
            except ValueError:
                continue
            print("\n" + render(f"SPEAKER {name}", s, a.max_diff))
            result["speakers"][name] = _num(s)
    if a.json:
        with open(a.json, "w", encoding="utf-8") as f:
            json.dump(result, f, indent=2, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main())
