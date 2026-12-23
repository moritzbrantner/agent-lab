"""Exact cost of the agent loop itself: how much text it sends to a model again.

check            compare with the committed results, exit 1 on any difference
update           rewrite the committed results after an intended change
evidence DIR     write one Performance Evidence document per result row

The replies are scripted, so no model runs and every value is a count.
"""

import asyncio
import difflib
import hashlib
import json
import platform
import subprocess
import sys
from pathlib import Path

from agent_lab.experiments import ROOT, canonical
from agent_lab.runtime import (
    AgentConfig,
    AgentState,
    FunctionAdapter,
    Reply,
    ToolCall,
    run,
)

RESULTS = ROOT / ".performance/results.json"
STEPS = (2, 4, 8, 16, 32)
POLICIES = ("full", "retained")
# What one tool call returns: a page of source, or a search without a match.
WORKLOADS = {
    "read": {"path": "src/module.py", "lines": "x" * 1024},
    "search": {"matches": []},
}


async def measure(result, policy, steps):
    """One tool call per step, then an answer, counting what each request repeats."""
    requests = []

    def respond(messages, config):
        requests.append(len(canonical(messages).encode()))
        if len(requests) > steps:
            return Reply(content="done")
        call = ToolCall("tool", {"query": f"line {len(requests)}"})
        return Reply(content="next", calls=(call,))

    config = AgentConfig(
        context_policy=policy, max_steps=steps + 1, max_tool_calls=steps
    )
    state = await run(
        FunctionAdapter(respond),
        {"tool": lambda arguments: result},
        config,
        AgentState("Repair the module."),
    )
    if state.output != "done" or state.tool_calls != steps:
        raise AssertionError("The scripted run did not finish")
    return {
        "policy": policy,
        "steps": steps,
        "model_calls": state.model_calls,
        "request_bytes": sum(requests),
        "last_request_bytes": requests[-1],
    }


async def measure_all():
    return [
        {
            "id": name,
            "results": [
                await measure(result, policy, steps)
                for policy in POLICIES
                for steps in STEPS
            ],
        }
        for name, result in WORKLOADS.items()
    ]


def _git(*arguments):
    command = ("git", *arguments)
    return subprocess.run(
        command, cwd=ROOT, check=True, text=True, stdout=subprocess.PIPE
    ).stdout.strip()


def _sha256(content):
    return f"sha256:{hashlib.sha256(content).hexdigest()}"


def _counter(name, value, unit, kind):
    return {"name": name, "value": value, "unit": unit, "measurement_type": kind}


def write_evidence(results, directory):
    directory.mkdir(parents=True, exist_ok=True)
    python = platform.python_version()
    environment = f"{platform.system()} {platform.machine()} {python}"
    source = {
        "repository": "https://github.com/moritzbrantner/agent-lab",
        "revision": _git("rev-parse", "HEAD"),
        "dirty": bool(_git("status", "--porcelain")),
    }
    for workload in results:
        for row in workload["results"]:
            scenario = f"{workload['id']}/{row['policy']}/{row['steps']}"
            identity = scenario.encode() + Path(__file__).read_bytes()
            document = {
                "schema_version": "1.0.0",
                "scenario": {
                    "id": f"agent-lab/{scenario}",
                    "workload": {"id": scenario, "hash": _sha256(identity)},
                },
                "source": source,
                "environment": {
                    "fingerprint": _sha256(environment.encode()),
                    "collector": {"name": "agent-lab-performance", "version": "1.0.0"},
                },
                "measurements": {
                    "useful_work": [
                        _counter("agent.tool_calls", row["steps"], "count", "counter")
                    ],
                    "induced_work": [
                        _counter(
                            "agent.model_calls", row["model_calls"], "count", "counter"
                        ),
                        _counter(
                            "agent.request_bytes", row["request_bytes"], "byte", "size"
                        ),
                        _counter(
                            "agent.last_request_bytes",
                            row["last_request_bytes"],
                            "byte",
                            "size",
                        ),
                    ],
                    "outcomes": [],
                },
            }
            path = directory / f"{scenario.replace('/', '-')}.json"
            path.write_text(json.dumps(document, indent=2) + "\n")


def main():
    match sys.argv[1:]:
        case ["check" | "update" as command]:
            directory = None
        case ["evidence" as command, directory]:
            pass
        case _:
            print(__doc__, file=sys.stderr)
            return 2
    results = asyncio.run(measure_all())
    output = json.dumps(results, indent=2) + "\n"
    if command == "update":
        RESULTS.write_text(output)
    elif command == "evidence":
        write_evidence(results, Path(directory))
    elif output != RESULTS.read_text():
        committed = RESULTS.read_text().splitlines(True)
        changed = output.splitlines(True)
        sys.stdout.writelines(
            difflib.unified_diff(committed, changed, "committed", "this change")
        )
        print(
            "Cost changed. If intended, run `python -m agent_lab.performance update` "
            "and explain it in the pull request."
        )
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
