import json
import re
import unittest

from agent_lab.corpus_experiment import group_label
from agent_lab.experiments import ROOT
from agent_lab.site import site_data


class SiteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = site_data()

    def test_repairs_agree_with_a_recount_of_the_single_run_files(self):
        # The export reads the collected results. This reads every run on its own.
        manifest = json.loads(
            (ROOT / "evidence/corpus/local-v1/cold-results.json").read_text()
        )
        cold = {result["run_id"] for result in manifest}
        counted = {}
        for path in (ROOT / "evidence/corpus/local-v1/runs").glob("*/result.json"):
            result = json.loads(path.read_text())
            if result["run_id"] in cold:
                continue
            own = counted.setdefault(group_label(result), [0, 0, 0, 0])
            own[0] += 1
            own[1] += result["correctness"]["status"] == "pass"
            own[2] += result["work"]["input_tokens"]
            own[3] += result["work"]["model_calls"]
        self.assertEqual(
            {
                strategy["id"]: [
                    strategy["development"]["samples"]
                    + strategy["held_out"]["samples"],
                    strategy["development"]["passed"] + strategy["held_out"]["passed"],
                    strategy["totals"]["input_tokens"],
                    strategy["totals"]["model_calls"],
                ]
                for strategy in self.data["repairs"]["strategies"]
            },
            counted,
        )

    def test_every_repair_has_an_outcome_and_every_failure_a_reason(self):
        tasks = self.data["repairs"]["tasks"]
        self.assertEqual(len(tasks), 35)
        for task in tasks:
            self.assertEqual(len(task["outcomes"]), 3)
            for outcome in task["outcomes"].values():
                passed = outcome["status"] == "pass"
                self.assertEqual(outcome["signature"] is None, passed, task["id"])
        for report in self.data["failures"].values():
            counted = sum(entry["samples"] for entry in report["signatures"])
            self.assertEqual(counted, report["failed"])
            self.assertEqual(report["unclassified"], 0)

    def test_a_run_changed_the_source_exactly_when_it_kept_a_patch(self):
        for task in self.data["repairs"]["tasks"]:
            tests = task["tests"]
            self.assertEqual(len(task["failing_tests"]), tests["fail_to_pass"])
            for outcome in task["outcomes"].values():
                patch = ROOT / outcome["run"] / "patch.diff"
                self.assertEqual(outcome["changed"], bool(patch.read_text()))
                passed = outcome["status"] == "pass"
                self.assertEqual(
                    passed,
                    outcome["fail_to_pass"] == tests["fail_to_pass"]
                    and outcome["pass_to_pass"] == tests["pass_to_pass"],
                )
                self.assertLessEqual(passed, outcome["changed"])
                refused = outcome["signature"] == "rejected-tool-arguments"
                self.assertEqual(bool(outcome["refused_tool"]), refused)

    def test_every_measured_section_names_its_machine_and_source(self):
        sections = [
            self.data["repairs"],
            self.data["models"],
            self.data["release"],
            *self.data["experiments"],
        ]
        for section in sections:
            self.assertTrue((ROOT / section["source"]).is_dir())
            self.assertIn("RTX 3060 Ti", section["machine"]["gpu"])
        for experiment in self.data["experiments"]:
            for variant in experiment["variants"]:
                spent = any(task["generated_tokens"] for task in variant["tasks"])
                self.assertEqual(bool(variant["model"]), spent, variant["id"])

    def test_nothing_private_or_unpublished_is_exported(self):
        text = json.dumps(self.data)
        for pattern in (r"/home/", r"/tmp", r"/usr", r"\b[\w.]+@[\w.]+\b", r"sk-\w+"):
            self.assertIsNone(re.search(pattern, text), pattern)
        keys = set(re.findall(r'"(\w+)":', text))
        private = {"messages", "content", "statement", "patch", "profile", "platform"}
        self.assertEqual(keys & private, set())
