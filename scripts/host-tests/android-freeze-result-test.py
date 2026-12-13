import importlib.util
import tempfile
import unittest
from pathlib import Path
from xml.sax.saxutils import quoteattr

spec = importlib.util.spec_from_file_location("freeze_result", Path(__file__).parents[1] / "android-freeze-result.py")
result = importlib.util.module_from_spec(spec)
spec.loader.exec_module(result)


class EvidenceTest(unittest.TestCase):
    def sample(self, names, mode="full", suffix="", counters="", duplicate=False):
        with tempfile.TemporaryDirectory() as directory:
            def case(name):
                return "<testcase classname=" + quoteattr(result.CLASS) + " name=" + quoteattr(name) + ">" + suffix + "</testcase>"
            xml = "<testsuite " + counters + ">" + "".join(map(case, names)) + "</testsuite>"
            Path(directory, "TEST-one.xml").write_text(xml)
            if duplicate:
                Path(directory, "TEST-two.xml").write_text(xml)
            return result.summarize(directory, mode)

    def test_full_pass(self):
        self.assertTrue(self.sample(result.FULL)["complete"])

    def test_isolated_pass(self):
        self.assertTrue(self.sample([result.COLD], "isolated")["complete"])

    def test_missing(self):
        value = self.sample([result.COLD])
        self.assertEqual((value["passed"], len(value["missing"]), value["complete"]), (1, 10, False))

    def test_skipped(self):
        self.assertEqual(self.sample([result.COLD], "isolated", "<skipped/>")["passed"], 0)

    def test_failure(self):
        self.assertEqual(self.sample([result.COLD], "isolated", "<failure/>")["passed"], 0)

    def test_error(self):
        self.assertEqual(self.sample([result.COLD], "isolated", "<error/>")["passed"], 0)

    def test_duplicate(self):
        self.assertFalse(self.sample([result.COLD], "isolated", duplicate=True)["complete"])

    def test_unexpected(self):
        self.assertFalse(self.sample([result.COLD, "unrelated"], "isolated")["complete"])

    def test_suite_error(self):
        self.assertFalse(self.sample([result.COLD], "isolated", counters='errors="1"')["complete"])

    def test_invalid_xml(self):
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, "TEST-broken.xml").write_text("<")
            self.assertFalse(result.summarize(directory, "isolated")["complete"])

    def test_no_report(self):
        with tempfile.TemporaryDirectory() as directory:
            self.assertEqual(result.summarize(directory, "full")["passed"], 0)


if __name__ == "__main__":
    unittest.main()
