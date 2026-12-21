import json
import shutil
import tempfile
import unittest
from pathlib import Path

from agent_lab.experiments import ROOT
from agent_lab.permissions import SandboxUnavailable
from agent_lab.repository_experiment import repository_run
from agent_lab.repository_workload import (
    ADDITION,
    NEEDLE,
    RepositorySetupUnavailable,
    check_patch,
    reference_patch,
    require_passing_check,
    safe_patch,
)
from agent_lab.runtime import (
    AgentConfig,
    AgentState,
    Feedback,
    Reply,
    SequenceAdapter,
    ToolCall,
)


class RepositoryWorkloadTests(unittest.IsolatedAsyncioTestCase):
    async def test_real_historical_patch_has_independent_negative_and_positive_controls(
        self,
    ):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fixture = ROOT / "benchmarks/repositories/unknown-usage-v1"
            shutil.copytree(fixture, root, dirs_exist_ok=True)
            original = (root / "runtime.py").read_text()
            try:
                before = await check_patch(root, allow_baseline=True)
            except SandboxUnavailable as error:
                self.skipTest(str(error))
            self.assertEqual(before["status"], "fail")
            (root / "runtime.py").write_text(reference_patch(original))
            self.assertTrue(safe_patch(original, (root / "runtime.py").read_text()))
            self.assertEqual((await check_patch(root))["status"], "pass")
            (root / "runtime.py").write_text(
                reference_patch(original) + '\nprint("owned")\n'
            )
            self.assertEqual((await check_patch(root))["status"], "fail")

    def test_fixture_source_and_patch_authority_are_immutable(self):
        original = (
            ROOT / "benchmarks/repositories/unknown-usage-v1/runtime.py"
        ).read_text()
        patch = reference_patch(original)
        self.assertFalse(
            safe_patch(
                original,
                patch.replace(
                    "raise\n            state.steps",
                    'print("fake")\n            state.steps',
                ),
            )
        )
        self.assertFalse(safe_patch(original, patch + "\nimport os\n"))

    def test_completion_needs_a_passing_check_after_the_last_edit(self):
        state = AgentState("repair")
        edit = {"name": "replace_text", "arguments": {}, "result": None}
        rejected = {**edit, "result": {"error": "ValueError", "effect": "none"}}
        passed = {"name": "check_patch", "arguments": {}, "result": {"status": "pass"}}
        failed = {"name": "check_patch", "arguments": {}, "result": {"status": "fail"}}
        for memory, accepted in (
            ([], False),
            ([edit], False),
            ([edit, failed], False),
            ([edit, passed], True),
            ([edit, passed, edit], False),
            ([edit, passed, rejected], True),
        ):
            state.working_memory = memory
            self.assertEqual(require_passing_check(state, {}) is None, accepted)

    async def test_iterative_strategy_recovers_from_runtime_check_verdicts(self):
        adapter = SequenceAdapter(
            [
                Reply("patch ready"),
                Reply(calls=(ToolCall("read_source", {"path": "runtime.py"}),)),
                Reply(calls=(ToolCall("replace_text", {"old": "absent", "new": ""}),)),
                Reply(
                    calls=(
                        ToolCall(
                            "replace_text", {"old": NEEDLE, "new": NEEDLE + ADDITION}
                        ),
                    )
                ),
                Reply("patch ready"),
                Reply(calls=(ToolCall("check_patch", {}),)),
                Reply("patch ready"),
            ]
        )
        with tempfile.TemporaryDirectory() as directory:
            try:
                result = await repository_run(
                    adapter,
                    AgentConfig(model="historical-reference", max_steps=8),
                    Path(directory),
                    feedback=Feedback(require_passing_check),
                )
            except (RepositorySetupUnavailable, SandboxUnavailable) as error:
                self.skipTest(str(error))
            run_root = Path(directory) / result["run_id"]
            verification = json.loads((run_root / "verification.json").read_text())
        self.assertEqual(result["correctness"]["status"], "pass")
        self.assertEqual(verification["feedback"], ["completion", "completion"])
        self.assertEqual(result["work"]["model_calls"], 7)
        self.assertEqual(result["work"]["tool_calls"], 4)
        self.assertEqual(
            result["configuration"]["options"]["strategy"], Feedback().name
        )
