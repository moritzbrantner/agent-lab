"""Rules that must hold for any input, checked with a fixed random seed."""

import asyncio
import copy
import json
import unittest

from hypothesis import given, settings
from hypothesis import strategies as st

from agent_lab.experiments import ROOT, canonical, compare
from agent_lab.runtime import (
    AgentConfig,
    AgentState,
    FunctionAdapter,
    Reply,
    ToolCall,
    run,
)

SAMPLE = json.loads(
    (ROOT / "evidence/baselines/local-v1/results.jsonl").read_text().splitlines()[0]
)
FLIPPED = {
    "candidate_dominates": "baseline_dominates",
    "baseline_dominates": "candidate_dominates",
}
fixed = settings(derandomize=True, deadline=None, max_examples=200)
cost = st.none() | st.integers(0, 3)
measured = st.tuples(st.none() | st.sampled_from((0, 1)), cost, cost, cost)


def result(score, tokens, wall, ram):
    value = copy.deepcopy(SAMPLE)
    status = {None: "error", 0: "fail", 1: "pass"}[score]
    value["correctness"].update(status=status, score=score)
    value["work"]["generated_tokens"] = tokens
    value["measurements"].update(wall_seconds=wall, peak_ram_bytes=ram)
    return value


class PropertyTests(unittest.TestCase):
    @fixed
    @given(measured, measured)
    def test_a_comparison_only_claims_what_no_view_contradicts(self, first, second):
        verdict = compare(result(*first), result(*second))
        mirrored = compare(result(*second), result(*first))
        for index, name in enumerate(
            ("generated_tokens", "wall_seconds", "peak_ram_bytes"), 1
        ):
            pair = (first[0], first[index]), (second[0], second[index])
            if None in pair[0] + pair[1]:
                expected = "unavailable"
            else:
                # How the candidate changes: +1 better, -1 worse, per question.
                better = pair[1][0] - pair[0][0]
                cheaper = pair[0][1] - pair[1][1]
                signs = {(x > 0) - (x < 0) for x in (better, cheaper)} - {0}
                expected = {
                    frozenset(): "equivalent",
                    frozenset({1}): "candidate_dominates",
                    frozenset({-1}): "baseline_dominates",
                    frozenset({1, -1}): "tradeoff",
                }[frozenset(signs)]
            self.assertEqual(verdict[name], expected)
            self.assertEqual(mirrored[name], FLIPPED.get(expected, expected))

    @fixed
    @given(
        st.lists(st.lists(st.integers(0, 99), min_size=1, max_size=3), max_size=6),
        st.sampled_from(("full", "retained")),
    )
    def test_every_request_carries_every_finished_tool_result(self, plan, policy):
        requests = []

        def respond(messages, config):
            requests.append(canonical(messages))
            if len(requests) > len(plan):
                return Reply(content="done")
            values = plan[len(requests) - 1]
            return Reply(calls=tuple(ToolCall("echo", {"value": v}) for v in values))

        config = AgentConfig(
            context_policy=policy, max_steps=len(plan) + 1, max_tool_calls=18
        )
        tools = {"echo": lambda arguments: {"echoed": arguments["value"]}}
        state = asyncio.run(
            run(FunctionAdapter(respond), tools, config, AgentState("Echo."))
        )
        self.assertEqual(state.tool_calls, sum(map(len, plan)))
        self.assertEqual(len(requests), len(plan) + 1)
        for step, request in enumerate(requests):
            finished = [value for values in plan[:step] for value in values]
            seen = [
                int(part.split("}")[0])
                for part in request.replace("\\", "").split('"echoed":')[1:]
            ]
            self.assertEqual(seen, finished)
