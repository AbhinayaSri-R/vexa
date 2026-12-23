# postprocess/tests

| File | Pins |
|---|---|
| `test_contract.py` | the model-output contract and its content checks: structure, the owner / due / quote rules against a transcript, Indic-script matching, title choice |
| `test_timeline.py` | which recording plays and where t = 0 is, timed lines with aliased names, the speaker list; the chat prompt (times, aliases, the "say it is not there" rule, history, truncation, injection stays in the transcript block); which cited times are real |
| `test_worker.py` | the worker's decisions with a scripted model: retry with the exact error shown back, skip messages, ticks surviving a regeneration |

```bash
python -m unittest discover -s tests -v      # from core/meetings/services/postprocess
```
The first two need only the standard library; `test_worker.py` needs the service's dependencies (run it in the image).
