import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import wer_eval as w  # noqa: E402

try:
    import jiwer  # noqa: F401
    HAVE_JIWER = True
except ImportError:
    HAVE_JIWER = False


class Time(unittest.TestCase):
    def test_parse(self):
        self.assertEqual(w.parse_time("1:19"), 79)
        self.assertEqual(w.parse_time("1:02:03"), 3723)
        self.assertEqual(w.parse_time("79"), 79)
        with self.assertRaises(ValueError):
            w.parse_time("a:b")

    def test_fmt(self):
        self.assertEqual(w.fmt_time(79), "01:19")
        self.assertEqual(w.fmt_time(3723), "1:02:03")


class Normalise(unittest.TestCase):
    def test_latin(self):
        self.assertEqual(w.normalise("Hello,  World! It's 5pm."), "hello world it s 5pm")

    def test_hindi_danda_and_digits(self):
        self.assertEqual(w.normalise("मैं ठीक हूँ। १२ लोग"), "मैं ठीक हूँ 12 लोग")

    def test_nukta_forms_equal(self):
        self.assertEqual(w.normalise("ड़"), w.normalise("ड़"))

    def test_zero_width_ignored(self):
        self.assertEqual(w.normalise("క్రి‌య"), w.normalise("క్రియ"))

    def test_telugu_vowel_signs_kept(self):
        self.assertEqual(w.normalise("నమస్కారం, అండి!"), "నమస్కారం అండి")
        self.assertNotEqual(w.normalise("కి"), w.normalise("క"))


class Reference(unittest.TestCase):
    def test_plain_text_is_not_labelled(self):
        t = w.parse_reference("# c\nNote: this is plain\nmore words here\nand more\n")
        self.assertEqual(t, [(None, "Note: this is plain more words here and more")])

    def test_labelled_with_continuation(self):
        t = w.parse_reference("Asha: hello there\nthen more\nRavi: hi\n")
        self.assertEqual(t, [("Asha", "hello there then more"), ("Ravi", "hi")])

    def test_empty(self):
        self.assertEqual(w.parse_reference("# only a comment\n\n"), [])


LINES = [
    {"t": 79.0, "speaker": "Asha", "original": "Speaker 1", "text": "one"},
    {"t": 90.0, "speaker": "Ravi", "original": "Speaker 2", "text": "two"},
    {"t": 200.0, "speaker": "Asha", "original": "Speaker 1", "text": "three"},
]


class Select(unittest.TestCase):
    def test_start_in_range(self):
        self.assertEqual([x["text"] for x in w.select_lines(LINES, 79, 200)], ["one", "two"])

    def test_pairs_by_display_or_original(self):
        turns = [("asha", "x y"), ("Speaker 2", "z"), ("Nobody", "q")]
        pairs, unmatched = w.speaker_pairs(turns, LINES, {})
        self.assertEqual(pairs["Asha"], ("x y", "one three"))
        self.assertEqual(pairs["Ravi"], ("z", "two"))
        self.assertEqual(unmatched, ["Nobody"])

    def test_map(self):
        pairs, _ = w.speaker_pairs([("A.", "x")], LINES, {"A.": "Ravi"})
        self.assertIn("Ravi", pairs)


@unittest.skipUnless(HAVE_JIWER, "jiwer not installed")
class Scoring(unittest.TestCase):
    def test_counts(self):
        s = w.score("the cat sat on the mat", "the cat sat on a mat today")
        self.assertEqual((s.substitutions, s.deletions, s.insertions), (1, 0, 1))
        self.assertAlmostEqual(s.wer, 2 / 6)
        self.assertEqual(len(s.diff), 2)
        self.assertIn("[the >> a]", s.diff[0])
        self.assertIn("[+today]", s.diff[1])

    def test_perfect_after_normalising(self):
        s = w.score("Hello, World!", "hello world")
        self.assertEqual((s.wer, s.cer, s.diff), (0.0, 0.0, []))

    def test_telugu(self):
        s = w.score("నేను రేపు వస్తాను", "నేను రేపు వస్తా")
        self.assertEqual(s.substitutions, 1)
        self.assertGreater(s.cer, 0)

    def test_empty_reference_rejected(self):
        with self.assertRaises(ValueError):
            w.score("... !!!", "x")


if __name__ == "__main__":
    unittest.main()
