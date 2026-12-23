"""One call to an OpenAI-compatible chat endpoint. The provider and model come from the settings.

Failures are raised as `LlmError` carrying a short code only (never the request or the response body, which
holds the transcript or the model's words), so an error is safe to log and to store as a row's `message`.
"""
from __future__ import annotations

import json

import httpx

from .config import Settings


class LlmError(Exception):
    def __init__(self, code: str, retryable: bool):
        super().__init__(code)
        self.code, self.retryable = code, retryable


def _check_status(code: int) -> None:
    """Map a provider status to an `LlmError` with a short, content-free code."""
    if code in (401, 403):
        raise LlmError(f"model refused the key ({code})", False)
    if code == 429 or code >= 500:
        raise LlmError(f"model busy or failing ({code})", True)
    if code != 200:
        raise LlmError(f"model rejected the request ({code})", False)


class Llm:
    def __init__(self, settings: Settings):
        self.s = settings
        self._json_mode = True                      # turned off for good if the provider rejects it

    async def stream(self, messages: list[dict]):
        """Yield the reply's text as it arrives. Raises `LlmError` on the first read if the provider refuses,
        so a caller can still answer with an error status before it has sent anything."""
        body = {"model": self.s.llm_model, "messages": messages, "temperature": 0.2, "stream": True}
        try:
            async with httpx.AsyncClient(timeout=self.s.llm_timeout_s) as client:
                async with client.stream("POST", f"{self.s.llm_base_url}/chat/completions", json=body,
                                         headers={"Authorization": f"Bearer {self.s.llm_api_key}"}) as r:
                    _check_status(r.status_code)
                    async for line in r.aiter_lines():
                        line = line.strip()
                        if not line.startswith("data:"):
                            continue
                        data = line[5:].strip()
                        if data == "[DONE]":
                            return
                        try:
                            delta = json.loads(data)["choices"][0]["delta"].get("content")
                        except (ValueError, KeyError, IndexError, TypeError):
                            continue                         # a keep-alive or a part we do not use
                        if delta:
                            yield delta
        except httpx.TimeoutException:
            raise LlmError("model timed out", True) from None
        except httpx.HTTPError as e:
            raise LlmError(f"model unreachable ({type(e).__name__})", True) from None

    async def complete(self, messages: list[dict]) -> tuple[str, str]:
        """Return (reply text, the model name the provider reports)."""
        body = {"model": self.s.llm_model, "messages": messages, "temperature": 0.2}
        if self._json_mode:
            body["response_format"] = {"type": "json_object"}
        try:
            async with httpx.AsyncClient(timeout=self.s.llm_timeout_s) as client:
                r = await client.post(f"{self.s.llm_base_url}/chat/completions", json=body,
                                      headers={"Authorization": f"Bearer {self.s.llm_api_key}"})
                if r.status_code == 400 and self._json_mode:
                    self._json_mode = False          # this provider has no JSON mode: ask in plain text, validate anyway
                    body.pop("response_format", None)
                    r = await client.post(f"{self.s.llm_base_url}/chat/completions", json=body,
                                          headers={"Authorization": f"Bearer {self.s.llm_api_key}"})
        except httpx.TimeoutException:
            raise LlmError("model timed out", True) from None
        except httpx.HTTPError as e:
            raise LlmError(f"model unreachable ({type(e).__name__})", True) from None

        if r.status_code in (401, 403):
            raise LlmError(f"model refused the key ({r.status_code})", False)
        if r.status_code == 429 or r.status_code >= 500:
            raise LlmError(f"model busy or failing ({r.status_code})", True)
        if r.status_code != 200:
            raise LlmError(f"model rejected the request ({r.status_code})", False)
        try:
            data = r.json()
            text = data["choices"][0]["message"]["content"] or ""
            return text, str(data.get("model") or self.s.llm_model)
        except (ValueError, KeyError, IndexError, TypeError):
            raise LlmError("model reply was not a chat completion", True) from None
