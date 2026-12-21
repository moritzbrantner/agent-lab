import json
import tempfile
import unittest

from agent_lab.experiments import ROOT
from agent_lab.failures import REPOSITORY_TOOLS, classify, failure_report

TOOL_TASK = {
    "tools": ["sort"],
    "fixture_plan": [[{"name": "sort", "arguments": {"records": [1]}}]],
    "expected": "[1]",
}
SAMPLE = {"configuration": {"max_output_tokens": 256}}


def trace(*steps, replayable=True):
    events, payloads = [], {}
    for index, (kind, payload) in enumerate(steps):
        events.append({"sequence": index, "kind": kind, "content_ref": str(index)})
        payloads[str(index)] = payload
    return {"replayable": replayable, "events": events, "payloads": payloads}


def request(prompt="Task"):
    return ("model_request", {"messages": [{"role": "user", "content": prompt}]})


def reply(content, *calls, **extra):
    return ("model_response", {"content": content, "calls": list(calls), **extra})


SORT = {"name": "sort", "arguments": {"records": [1]}}


class FailureTaxonomyTests(unittest.TestCase):
    def test_retained_report_classifies_every_release_failure(self):
        root = ROOT / "evidence/failures/local-v1/report.json"
        retained = json.loads(root.read_text())
        report = failure_report(
            ROOT / "evidence/release/local-v1", [ROOT / "evidence/repository/local-v1"]
        )
        self.assertEqual(report, retained)
        self.assertEqual(report["counts"]["warm"], 35)
        self.assertEqual(report["counts"]["cold"], 7)
        self.assertEqual(report["counts"]["unclassified"], 0)
        for sample in report["samples"]:
            self.assertIn(sample["class"], report["taxonomy"])
            self.assertTrue((ROOT / sample["run"] / "trace.json").is_file())
            self.assertTrue(sample["evidence_events"])
        ranked = [entry["warm"] for entry in report["classes"]]
        self.assertEqual(ranked, sorted(ranked, reverse=True))
        self.assertTrue(all(entry["requirements"] for entry in report["classes"]))
        self.assertTrue(all(s["deterministic_check"] for s in report["first_slices"]))

    def test_wrapped_answer_is_protocol_not_capability(self):
        result = classify(
            SAMPLE,
            trace(
                request(),
                reply('{"r":[0]}', SORT),
                ("tool_result", {"name": "sort", "value": [1]}),
                reply('{"r":[1]}'),
            ),
            TOOL_TASK,
        )
        self.assertEqual(result["signature"], "answer-wrapped")
        self.assertEqual(result["class"], "instruction-protocol")
        self.assertIn("answer-drafted-before-tool-results", result["contributing"])

    def test_answer_repeating_pre_tool_draft_ignores_tool_result(self):
        result = classify(
            SAMPLE,
            trace(
                request(),
                reply("[0]", SORT),
                ("tool_result", {"name": "sort", "value": [1]}),
                reply("[0]"),
            ),
            TOOL_TASK,
        )
        self.assertEqual(result["signature"], "answer-ignores-tool-result")

    def test_tool_plan_and_argument_deviation(self):
        other = {"name": "sort", "arguments": {"records": [2]}}
        steps = (request(), reply("", other), reply("[2]"))
        result = classify(SAMPLE, trace(*steps), TOOL_TASK)
        self.assertEqual(result["signature"], "wrong-tool-arguments")
        steps = (request(), reply("", SORT, SORT), reply("[2]"))
        result = classify(SAMPLE, trace(*steps), TOOL_TASK)
        self.assertEqual(result["class"], "planning")

    def test_unregistered_tool_retains_discarded_correct_content(self):
        task = {"tools": [], "fixture_plan": [], "expected": "49"}
        result = classify(
            SAMPLE,
            trace(
                request(),
                reply("49", {"name": "sum", "arguments": {}}),
                ("failure", {"category": "RuntimeFailure"}),
            ),
            task,
        )
        self.assertEqual(result["signature"], "unregistered-tool")
        self.assertIn("correct-content-discarded", result["contributing"])

    def test_truncated_malformed_reply_and_form_violation(self):
        task = {"tools": [], "fixture_plan": [], "expected": "49"}
        broken = reply("", output_tokens=256, failure=True)
        result = classify(SAMPLE, trace(request(), broken), task)
        self.assertEqual(result["signature"], "truncated-malformed-reply")
        result = classify(SAMPLE, trace(request(), reply("no")), task)
        self.assertEqual(result["signature"], "answer-form-violation")
        result = classify(SAMPLE, trace(request(), reply("48")), task)
        self.assertEqual(result["signature"], "wrong-answer")

    def test_unobservable_failures_stay_unclassified(self):
        task = {"tools": [], "fixture_plan": [], "expected": "49"}
        result = classify(SAMPLE, trace(request(), replayable=False), task)
        self.assertEqual(result["class"], "unclassified")
        failure = ("failure", {"category": "RuntimeFailure"})
        result = classify(SAMPLE, trace(request(), reply("", SORT), failure), TOOL_TASK)
        self.assertEqual(result["class"], "unclassified")
        self.assertIn("reason", result)

    def test_repository_completion_requires_passing_check(self):
        verification = {"after": {"reason": "failed"}}
        edit = {"name": "replace_text", "arguments": {}}
        check = {"name": "check_patch", "arguments": {}}
        steps = (request(), reply("", edit), reply("done"))
        result = classify(SAMPLE, trace(*steps), {}, verification)
        self.assertEqual(result["signature"], "unverified-completion")
        steps = (
            request(),
            reply("", edit, check),
            ("tool_result", {"name": "check_patch", "value": {"status": "pass"}}),
            reply("done"),
        )
        result = classify(SAMPLE, trace(*steps), {}, verification)
        self.assertEqual(result["signature"], "patch-rejected")

    def test_repository_tools_match_workload_registry(self):
        from agent_lab.repository_workload import RepositoryTools

        with tempfile.TemporaryDirectory() as directory:
            tools = RepositoryTools(directory, lambda *args: None).registry()
        self.assertEqual(tuple(tools), REPOSITORY_TOOLS)


if __name__ == "__main__":
    unittest.main()
