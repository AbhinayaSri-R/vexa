# postprocess/app

| File | Role |
|---|---|
| `contract.py` | the model's JSON contract for the automatic result, the prompt, and the content checks. Standard library only. |
| `timeline.py` | which recording plays, where t = 0 is (calibrated), and the transcript as timed lines. Standard library only. |
| `chatprompt.py` | what the per-meeting chat's model is told, and the check on which cited times are real. Standard library only. |
| `config.py` | settings from the environment; nothing hardcoded |
| `llm.py` | one OpenAI-compatible chat call, whole or streamed; errors carry a short code, never a body |
| `store.py` | all SQL; the atomic claim; the tables written are this service's own |
| `worker.py` | the loop: claim, read the transcript, ask, validate, store |
| `api.py` | the small Bearer-protected HTTP surface for the Terminal |
| `main.py` | uvicorn entry: starts the worker beside the API |

See the [service README](../README.md).
