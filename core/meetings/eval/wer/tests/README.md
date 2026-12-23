# eval/wer/tests

`test_wer_eval.py` — time parsing, normalisation (Latin, Hindi danda and digits, nukta forms, zero-width characters,
Telugu vowel signs kept), the reference parser (labelled, plain, continuation), line selection and speaker matching,
and scoring counts with `jiwer` (skipped if it is not installed).

```bash
python -m unittest discover -s tests -v      # from core/meetings/eval/wer
```
