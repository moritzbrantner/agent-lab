"""Trusted corpus worker: run one historical unittest file against candidate source.

Runs inside the offline sandbox as `python3.14 -I -S -c <source> ROOT NONCE MODULES`.
Candidate modules are imported first, from ROOT/src, before anything else can
import the installed standard-library copies. Results use repr, never a module
the candidate might replace, and are prefixed with the parent's per-run nonce.
"""

import sys

root, nonce, names = sys.argv[1], sys.argv[2], sys.argv[3].split(",")
del sys.argv[1:]
sys.path.insert(0, root + "/src")
loaded = {}
for name in names:
    __import__(name)
    loaded[name] = str(getattr(sys.modules[name], "__file__", None) or "")

import importlib.util  # noqa: E402
import unittest  # noqa: E402


class Outcomes(unittest.TestResult):
    def __init__(self):
        super().__init__()
        self.outcomes, self.messages = {}, {}

    def _record(self, test, outcome, error=None):
        key = test.id()
        if self.outcomes.get(key) in ("fail", "error"):
            return
        self.outcomes[key] = outcome
        if error is not None:
            self.messages[key] = self._exc_info_to_string(error, test)[-600:]

    def addSuccess(self, test):
        self._record(test, "pass")

    def addFailure(self, test, error):
        self._record(test, "fail", error)

    def addError(self, test, error):
        self._record(test, "error", error)

    def addSkip(self, test, reason):
        self._record(test, "skip")

    def addExpectedFailure(self, test, error):
        self._record(test, "xfail")

    def addUnexpectedSuccess(self, test):
        self._record(test, "fail")

    def addSubTest(self, test, subtest, error):
        if error is not None:
            failed = issubclass(error[0], test.failureException)
            self._record(test, "fail" if failed else "error", error)


report = {"modules": loaded}
if all(path.startswith(root + "/src/") for path in loaded.values()):
    spec = importlib.util.spec_from_file_location(
        "corpus_tests", root + "/test_target.py"
    )
    tests = importlib.util.module_from_spec(spec)
    sys.modules["corpus_tests"] = tests
    try:
        spec.loader.exec_module(tests)
        suite = unittest.defaultTestLoader.loadTestsFromModule(tests)
    except Exception as error:  # noqa: BLE001 - report collection failure
        report["collection_error"] = type(error).__name__ + ": " + str(error)[:400]
    else:
        result = Outcomes()
        suite.run(result)
        report["outcomes"], report["messages"] = result.outcomes, result.messages
else:
    report["collection_error"] = "candidate module shadowed by installed copy"
sys.stdout.write("\n" + nonce + repr(report) + "\n")
sys.stdout.flush()
