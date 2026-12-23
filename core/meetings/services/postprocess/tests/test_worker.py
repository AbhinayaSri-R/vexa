"""The worker's decision logic with a scripted model: no network, no database.

Needs the service's dependencies (the image has them):
    docker run --rm -v "<this service dir>:/srv:ro" -w /srv vexa-postprocess:dev python -m unittest discover -s tests -v
"""
import asyncio
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from app import contract as c  # noqa: E402
from app import config  # noqa: E402
from app.llm import LlmError  # noqa: E402
from app.worker import Worker, clip, merge_ticks, too_short_message  # noqa: E402

ROWS = [("Uma Devi", "We should ship the build on Friday at three thirty."),
        ("Neelima M", "I will fix the Docker container before that.")]
CORPUS = c.Corpus.from_rows(ROWS)
GOOD = ('{"title": "Release planning", "summary": "They planned the release.", "key_points": ["Ship Friday"], '
        '"action_items": [{"text": "Fix the Docker container", "owner": "Neelima", "due": null, '
        '"evidence": "I will fix the Docker container before that"}], "decisions": [], "followup": null}')


class ScriptedLlm:
    def __init__(self, *replies):
        self.replies, self.calls = list(replies), []

    async def complete(self, messages):
        self.calls.append(messages)
        r = self.replies.pop(0)
        if isinstance(r, Exception):
            raise r
        return r, "test-model"


def worker(llm):
    return Worker(config.load(), llm)


def run(coro):
    return asyncio.run(coro)


class Ask(unittest.TestCase):
    def test_a_good_first_reply_costs_one_call(self):
        llm = ScriptedLlm(GOOD)
        result, report, model = run(worker(llm)._ask([{"role": "user", "content": "t"}], CORPUS))
        self.assertEqual((len(llm.calls), model, result.title), (1, "test-model", "Release planning"))

    def test_a_broken_reply_is_sent_back_once_with_the_exact_error(self):
        llm = ScriptedLlm('{"title": "x"}', GOOD)
        result, _, _ = run(worker(llm)._ask([{"role": "user", "content": "t"}], CORPUS))
        self.assertEqual(len(llm.calls), 2)
        retry = llm.calls[1]
        self.assertEqual([m["role"] for m in retry][-2:], ["assistant", "user"])
        self.assertIn("exactly the keys", retry[-1]["content"])
        self.assertEqual(result.title, "Release planning")

    def test_a_second_broken_reply_fails_rather_than_looping(self):
        llm = ScriptedLlm("not json", "still not json")
        with self.assertRaises(c.InvalidOutput):
            run(worker(llm)._ask([{"role": "user", "content": "t"}], CORPUS))
        self.assertEqual(len(llm.calls), 2)

    def test_a_provider_error_propagates_with_its_retry_flag(self):
        llm = ScriptedLlm(LlmError("model busy or failing (429)", True))
        with self.assertRaises(LlmError) as cm:
            run(worker(llm)._ask([{"role": "user", "content": "t"}], CORPUS))
        self.assertTrue(cm.exception.retryable)

    def test_invented_owners_are_dropped_on_the_way_through(self):
        bad = GOOD.replace('"owner": "Neelima"', '"owner": "Priyanka"')
        result, report, _ = run(worker(ScriptedLlm(bad))._ask([{"role": "user", "content": "t"}], CORPUS))
        self.assertIsNone(result.action_items[0]["owner"])
        self.assertEqual(report.owners_dropped, 1)


class Helpers(unittest.TestCase):
    def test_skip_messages_say_how_much_was_captured(self):
        self.assertIn("Nothing was captured", too_short_message(0, 3))
        self.assertIn("1 transcript line captured", too_short_message(1, 3))
        self.assertIn("at least 3", too_short_message(2, 3))

    def test_a_regenerated_list_keeps_ticks_on_items_that_survive(self):
        old = [{"text": "Fix the Docker container.", "done": True}, {"text": "Gone", "done": True}]
        new = [{"id": "a1", "text": "fix the docker container", "done": False}, {"id": "a2", "text": "New", "done": False}]
        out = merge_ticks(old, new)
        self.assertEqual([i["done"] for i in out], [True, False])

    def test_clip_cuts_on_a_line_boundary(self):
        text = "aaaa\nbbbb\ncccc"
        self.assertEqual(clip(text, 100), (text, False))
        self.assertEqual(clip(text, 12), ("aaaa\nbbbb", True))


if __name__ == "__main__":
    unittest.main()
