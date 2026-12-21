import asyncio
import json
import shutil
import tempfile
import unittest
from pathlib import Path

from agent_lab.corpus import (
    CATEGORIES,
    CORPUS,
    corpus_report,
    evaluate,
    leakage_report,
    load_task,
    patch_guard,
    task_ids,
    visible_check,
)
from agent_lab.corpus_experiment import (
    CorpusTools,
    corpus_run,
    reference_adapter,
    reference_edits,
    report,
    require_passing_check,
    taxonomy,
)
from agent_lab.experiments import ROOT, canonical
from agent_lab.permissions import SandboxUnavailable
from agent_lab.repository_workload import RepositorySetupUnavailable
from agent_lab.runtime import (
    AgentConfig,
    Feedback,
    Reply,
    SequenceAdapter,
    ToolCall,
)

EVIDENCE = ROOT / "evidence/corpus/local-v1"


def apply_reference(task_id, workspace):
    for edit in reference_edits(task_id):
        path = Path(workspace) / edit["path"]
        text = path.read_text()
        if text.count(edit["old"]) != 1:
            raise AssertionError(f"{task_id}: reference hunk is not unique")
        path.write_text(text.replace(edit["old"], edit["new"]))


class CorpusTests(unittest.IsolatedAsyncioTestCase):
    def test_corpus_is_split_categorized_and_leak_free(self):
        ids = task_ids()
        self.assertGreaterEqual(len(ids), 20)
        tasks = [load_task(i) for i in ids]
        self.assertEqual({t["split"] for t in tasks}, {"development", "held-out"})
        self.assertTrue({t["category"] for t in tasks} <= set(CATEGORIES))
        for task in tasks:
            self.assertTrue(task["capabilities"])
            self.assertTrue(set(task["editable"]) <= set(task["workspace"]))
            self.assertEqual(leakage_report(task["id"])["status"], "pass")
        index = json.loads((CORPUS / "index.json").read_text())
        self.assertEqual(index, json.loads(canonical(corpus_report())))

    def test_leakage_check_detects_a_statement_that_contains_the_fix(self):
        from agent_lab import corpus

        task_id = task_ids()[0]
        # Leak an added historical line into a copied task statement.
        root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, root)
        copy = root / task_id
        shutil.copytree(CORPUS / task_id, copy)
        added = sorted(corpus.answer_lines(task_id))[0]
        manifest = json.loads((copy / "manifest.json").read_text())
        manifest["statement"] += "\n" + added
        (copy / "manifest.json").write_text(json.dumps(manifest))
        original = corpus.CORPUS
        corpus.CORPUS = root
        try:
            self.assertEqual(corpus.leakage_report(task_id)["status"], "fail")
        finally:
            corpus.CORPUS = original

    def test_patch_guard_protects_tests_and_evaluator_sensitive_names(self):
        task_id = task_ids()[0]
        manifest = load_task(task_id)
        original = CORPUS / task_id / "workspace"
        with tempfile.TemporaryDirectory() as directory:
            workspace = Path(directory) / "w"
            shutil.copytree(original, workspace)
            apply_reference(task_id, workspace)
            self.assertIsNone(patch_guard(manifest, original, workspace))
            source = workspace / manifest["editable"][0]
            source.write_text(
                source.read_text() + "\nimport sys\n_probe = sys.modules\n"
            )
            self.assertIn(
                "evaluator-sensitive", patch_guard(manifest, original, workspace)
            )
            shutil.copytree(original, workspace, dirs_exist_ok=True)
            tests = workspace / manifest["visible_tests"]
            tests.write_text(tests.read_text() + "\n")
            self.assertIn("protected", patch_guard(manifest, original, workspace))

    async def test_every_task_fails_before_and_passes_with_the_historical_fix(self):
        async def control(task_id):
            with tempfile.TemporaryDirectory() as directory:
                workspace = Path(directory) / "w"
                shutil.copytree(CORPUS / task_id / "workspace", workspace)
                before = await evaluate(task_id, workspace, allow_unchanged=True)
                apply_reference(task_id, workspace)
                after = await evaluate(task_id, workspace)
                visible = await visible_check(task_id, workspace)
            return task_id, before["status"], after["status"], visible["status"]

        gate = asyncio.Semaphore(6)

        async def bounded(task_id):
            async with gate:
                return await control(task_id)

        try:
            outcomes = await asyncio.gather(*(bounded(i) for i in task_ids()))
        except SandboxUnavailable as error:
            self.skipTest(str(error))
        for task_id, before, after, visible in outcomes:
            self.assertEqual(
                (before, after, visible), ("fail", "pass", "pass"), task_id
            )

    def test_tools_read_ranges_search_and_edit_only_declared_files(self):
        task_id = task_ids()[0]
        manifest = load_task(task_id)
        with tempfile.TemporaryDirectory() as directory:
            workspace = Path(directory) / "w"
            shutil.copytree(CORPUS / task_id / "workspace", workspace)
            tools = CorpusTools(task_id, workspace, lambda *_: None)
            editable = manifest["editable"][0]
            chunk = tools.read({"path": editable, "start": 2, "lines": 3})
            self.assertEqual((chunk["start"], chunk["end"]), (2, 4))
            with self.assertRaises(ValueError):
                tools.read({"path": "hidden/expected.json"})
            with self.assertRaises(ValueError):
                tools.read({"path": editable, "lines": 1000})
            first = chunk["text"].splitlines()[0].strip()
            if len(first) >= 3:
                found = tools.search({"pattern": first, "path": editable})
                self.assertTrue(found["matches"])
            with self.assertRaises(ValueError):
                tools.replace(
                    {"path": manifest["visible_tests"], "old": "a", "new": "b"}
                )

    async def test_reference_and_iterative_runs_use_the_canonical_contracts(self):
        task_id = task_ids()[0]
        manifest = load_task(task_id)
        edits = reference_edits(task_id)
        replies = [
            Reply("done"),
            Reply(calls=(ToolCall("read_source", {"path": manifest["editable"][0]}),)),
            *(Reply(calls=(ToolCall("replace_text", e),)) for e in edits),
            Reply("done"),
            Reply(calls=(ToolCall("check_patch", {}),)),
            Reply("done"),
        ]
        with tempfile.TemporaryDirectory() as directory:
            try:
                reference = await corpus_run(
                    task_id,
                    reference_adapter(task_id),
                    AgentConfig(model="historical-reference"),
                    Path(directory),
                )
                iterative = await corpus_run(
                    task_id,
                    SequenceAdapter(replies),
                    AgentConfig(model="historical-reference", max_steps=8 + len(edits)),
                    Path(directory),
                    feedback=Feedback(require_passing_check),
                )
            except (RepositorySetupUnavailable, SandboxUnavailable) as error:
                self.skipTest(str(error))
            verification = json.loads(
                (
                    Path(directory) / iterative["run_id"] / "verification.json"
                ).read_text()
            )
        self.assertEqual(reference["correctness"]["status"], "pass")
        self.assertEqual(reference["protocol"]["split"], manifest["split"])
        self.assertEqual(iterative["correctness"]["status"], "pass")
        self.assertEqual(verification["feedback"], ["completion", "completion"])

    def test_retained_corpus_baseline_is_recomputed_from_its_runs(self):
        if not EVIDENCE.exists():
            self.skipTest("no retained corpus evidence")
        results = [
            json.loads(line)
            for line in (EVIDENCE / "results.jsonl").read_text().splitlines()
        ]
        cold = json.loads((EVIDENCE / "cold-results.json").read_text())
        retained = json.loads((EVIDENCE / "report.json").read_text())
        self.assertEqual(json.loads(canonical(report(results, cold))), retained)
        self.assertEqual(
            retained["groups"]["reference-patch"]["all"]["passed"], len(task_ids())
        )
        failures = json.loads((EVIDENCE / "failures.json").read_text())
        self.assertEqual(json.loads(canonical(taxonomy(EVIDENCE))), failures)
        self.assertEqual(failures["counts"]["unclassified"], 0)
