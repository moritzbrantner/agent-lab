"""Historical repair corpus -> scoped agent patch -> hidden historical tests.

    uv run --locked python -m agent_lab.corpus_experiment --output .runs/corpus

Runs every corpus task through the canonical result/trace contracts for three
groups: the historical reference patch replayed through the same tools (a
positive control), the local model one-shot and the local model with
runtime-check feedback. Writes results, cold results, a per-task and aggregate
report and the failure taxonomy of every failed sample.
"""

import argparse
import asyncio
import difflib
import json
import re
import shutil
from dataclasses import asdict, replace
from pathlib import Path

from agent_lab.backends import OllamaAdapter
from agent_lab.baselines import inventory, unload_experiment_models, validate_manifest
from agent_lab.corpus import CORPUS, evaluate, load_task, task_ids, visible_check
from agent_lab.experiments import (
    ROOT,
    canonical,
    digest,
    summarize,
    validate_result,
)
from agent_lab.failures import ATTRIBUTION, CLASSES, SIGNATURES, _rank, collect
from agent_lab.permissions import Grant, LocalTools, Policy
from agent_lab.repository_workload import resolve_conventions
from agent_lab.runtime import (
    AgentConfig,
    AgentState,
    Feedback,
    Reply,
    SequenceAdapter,
    ToolCall,
    run,
)
from agent_lab.telemetry import (
    EnergyCounter,
    Telemetry,
    hardware_profile,
    software_identity,
)
from agent_lab.trace import Trace, atomic_json

READ_LINES, MAX_READ_LINES, SEARCH_MATCHES = 120, 200, 20
WARM_REPEATS = 1
PROMPT = (
    "You are repairing a real historical bug in a Python repository snapshot. "
    "Issue:\n{statement}\n\nSource files you may edit: {editable}. Other files: "
    "{readable}. Return JSON replies with content and calls. Tools: "
    "search_source(pattern: literal text, path: optional file) lists matching "
    "lines; read_source(path, start: first line, lines: at most "
    f"{MAX_READ_LINES}) returns file text; replace_text(path: editable file, "
    "old: existing text matching exactly once, new: replacement) edits a file; "
    "check_patch({{}}) runs the repository's existing tests against your change. "
    "Locate the cause, make the narrow fix, check and finish."
)


def require_passing_check(state, tools):
    """Completion needs a passing check_patch after the last successful edit."""
    verdict = None
    for entry in state.working_memory:
        failed = isinstance(entry["result"], dict) and "error" in entry["result"]
        if entry["name"] == "replace_text" and not failed:
            verdict = None
        elif entry["name"] == "check_patch":
            verdict = entry["result"]
    if verdict is not None and verdict.get("status") == "pass":
        return None
    if verdict is None:
        return (
            "Completion rejected: check_patch has not run since your last edit. "
            "Edit the source if needed, then call check_patch."
        )
    return (
        "Completion rejected: the last check_patch did not pass: "
        + canonical(verdict)
        + ". Revise the source and call check_patch again."
    )


class CorpusTools:
    def __init__(self, task_id, workspace, emit):
        self.task = load_task(task_id)
        self.workspace = Path(workspace).resolve()
        self.policy = Policy(
            [
                Grant("repositories", str(self.workspace), operation)
                for operation in ("read", "write")
            ],
            emit,
        )
        self.native = LocalTools(self.policy)

    def _text(self, name):
        if not isinstance(name, str) or name not in self.task["workspace"]:
            raise ValueError("Read outside the task's declared files")
        return self.native.read(
            {"scope": "repositories", "root": str(self.workspace), "path": name}
        )

    def read(self, args):
        name, start = args["path"], args.get("start", 1)
        count = args.get("lines", READ_LINES)
        if (
            type(start) is not int
            or type(count) is not int
            or start < 1
            or not 1 <= count <= MAX_READ_LINES
        ):
            raise ValueError(f"start >= 1 and 1 <= lines <= {MAX_READ_LINES}")
        lines = self._text(name).splitlines(keepends=True)
        chunk = lines[start - 1 : start - 1 + count]
        return {
            "path": name,
            "start": start,
            "end": start - 1 + len(chunk),
            "total_lines": len(lines),
            "text": "".join(chunk),
        }

    def search(self, args):
        pattern, only = args["pattern"], args.get("path")
        if not isinstance(pattern, str) or not 3 <= len(pattern) <= 200:
            raise ValueError("Pattern must be 3..200 characters of literal text")
        names = [only] if only is not None else sorted(self.task["workspace"])
        matches = []
        for name in names:
            for number, line in enumerate(self._text(name).splitlines(), 1):
                if pattern in line:
                    matches.append(f"{name}:{number}: {line.strip()[:200]}")
        return {"matches": matches[:SEARCH_MATCHES], "total": len(matches)}

    def replace(self, args):
        name, old, new = args["path"], args["old"], args["new"]
        if name not in self.task["editable"]:
            raise ValueError("Only the declared editable source files may change")
        if (
            not isinstance(old, str)
            or not isinstance(new, str)
            or not old
            or max(len(old), len(new)) > 8192
        ):
            raise ValueError("Edit must be a bounded exact replacement")
        text = self._text(name)
        if text.count(old) != 1:
            raise ValueError("Replacement must match exactly once")
        return self.native.write(
            {
                "scope": "repositories",
                "root": str(self.workspace),
                "path": name,
                "content": text.replace(old, new),
            }
        )

    async def check(self, args):
        return await visible_check(self.task["id"], self.workspace)

    def registry(self):
        return {
            "search_source": self.search,
            "read_source": self.read,
            "replace_text": self.replace,
            "check_patch": self.check,
        }


def reference_edits(task_id):
    """Historical source hunks as exact old/new replacements, in file order."""
    manifest = load_task(task_id)
    patch = (CORPUS / task_id / "hidden/reference.patch").read_text()
    edits, name, hunk = [], None, None
    for line in patch.splitlines(keepends=True):
        header = re.match(r"diff --git a/Lib/(\S+) b/", line)
        if header:
            name = "src/" + header.group(1)
            hunk = None
            continue
        if name not in manifest["editable"]:
            continue
        if line.startswith("@@"):
            hunk = {"path": name, "old": "", "new": ""}
            edits.append(hunk)
        elif hunk is not None and line[:1] in (" ", "-", "+"):
            if line[0] in " -":
                hunk["old"] += line[1:]
            if line[0] in " +":
                hunk["new"] += line[1:]
        elif hunk is not None and line.startswith("\\"):
            continue
    return edits


def reference_adapter(task_id):
    manifest = load_task(task_id)
    replies = [
        Reply(calls=(ToolCall("read_source", {"path": manifest["editable"][0]}),))
    ]
    replies += [
        Reply(calls=(ToolCall("replace_text", edit),))
        for edit in reference_edits(task_id)
    ]
    replies += [Reply(calls=(ToolCall("check_patch", {}),)), Reply("patch ready")]
    return SequenceAdapter(
        [replace(r, input_tokens=0, output_tokens=0) for r in replies]
    )


def prompt(manifest):
    return PROMPT.format(
        statement=manifest["statement"],
        editable=", ".join(manifest["editable"]),
        readable=", ".join(
            n for n in manifest["workspace"] if n not in manifest["editable"]
        ),
    )


async def corpus_run(
    task_id,
    adapter,
    config,
    output,
    *,
    repeat=0,
    hardware=None,
    software=None,
    conventions=None,
    feedback=None,
):
    manifest = load_task(task_id)
    fixture = CORPUS / task_id / "workspace"
    hardware, software = hardware or hardware_profile(), software or software_identity()
    conventions = conventions or resolve_conventions(fixture)
    config = replace(
        config,
        options={
            **config.options,
            "repository_fixture": digest(manifest),
            "convention_sourceRevision": conventions["sourceRevision"],
            "permission_profile": "historical-corpus-repair-v1",
            **({"strategy": feedback.name} if feedback else {}),
        },
    )
    run_id = digest(
        {
            "task": manifest,
            "configuration": asdict(config),
            "repeat": repeat,
            "hardware": hardware,
            "software": software,
        }
    )[:24]
    root, workspace = output / run_id, output / run_id / "workspace"
    if root.exists():
        raise ValueError("Corpus run already exists")
    shutil.copytree(fixture, workspace)
    active = resolve_conventions(workspace)
    if (
        active["sourceRevision"] != conventions["sourceRevision"]
        or active["files"] != conventions["files"]
    ):
        raise ValueError("Live policy drift during workload")
    atomic_json(root / "conventions.json", active)
    trace = Trace(run_id, manifest["id"], digest(asdict(config)), retain_content=True)
    meter = Telemetry(energy=EnergyCounter.discover())

    def emit(kind, payload):
        trace.emit(kind, payload)
        meter.emit(kind, payload)

    tools = CorpusTools(task_id, workspace, emit)
    atomic_json(root / "permissions.json", tools.policy.document())
    state = AgentState(prompt(manifest))
    agent_error = None
    meter.start()
    try:
        before = await evaluate(task_id, workspace, allow_unchanged=True)
        if before["status"] != "fail":
            raise ValueError("Historical negative control no longer fails")
        try:
            await run(adapter, tools.registry(), config, state, emit, feedback=feedback)
        except Exception as error:
            agent_error = type(error).__name__
        evaluated = await evaluate(task_id, workspace)
    finally:
        measurements, sources = meter.stop()
    correctness = {k: evaluated[k] for k in ("status", "score", "evaluator")}
    trace.emit("evaluator", correctness)
    patch = "".join(
        "".join(
            difflib.unified_diff(
                (fixture / name).read_text().splitlines(keepends=True),
                (workspace / name).read_text().splitlines(keepends=True),
                fromfile=f"a/{name}",
                tofile=f"b/{name}",
            )
        )
        for name in manifest["editable"]
    )
    (root / "patch.diff").write_text(patch)
    atomic_json(
        root / "verification.json",
        {
            "before": before,
            "after": evaluated,
            "agent_status": state.status,
            "agent_error": agent_error,
            "agent_output": state.output,
            "feedback": [m["feedback"] for m in state.messages if m.get("feedback")],
        },
    )
    for name in (
        "patch.diff",
        "verification.json",
        "permissions.json",
        "conventions.json",
    ):
        trace.artifact(name, root / name)
    trace.emit("measurements", {"values": measurements, "sources": sources})
    result = {
        "schema_version": 1,
        "run_id": run_id,
        "task": {
            "id": manifest["id"],
            "version": manifest["version"],
            "fixture_hash": digest(manifest),
        },
        "protocol": {
            "id": manifest["checker"],
            "split": manifest["split"],
            "repeat": repeat,
        },
        "configuration": asdict(config),
        "hardware": hardware,
        "software": software,
        "correctness": correctness,
        "work": {
            "input_tokens": state.input_tokens,
            "output_tokens": state.output_tokens,
            "generated_tokens": state.output_tokens,
            "model_calls": state.model_calls,
            "retries": state.retries,
            "tool_calls": state.tool_calls,
        },
        "measurements": measurements,
        "measurement_sources": sources,
        "artifacts": dict(trace.artifacts),
    }
    trace.save(root / "trace.json")
    # The workspace copy is reproducible from the fixture plus patch.diff.
    shutil.rmtree(workspace)
    atomic_json(root / "result.json", validate_result(result))
    return result


def taxonomy(bundle):
    """Per-task and aggregate failure classes over every failed local sample."""
    samples = [s for s in collect(bundle) if s["workload"] in task_ids()]
    classes = _rank(samples, {}, "class")
    for entry in classes:
        entry["description"] = CLASSES.get(entry["class"], "No observable model cause.")
    signatures = _rank(samples, {}, "signature")
    for entry in signatures:
        entry.update(SIGNATURES[entry["signature"]])
    per_task = {}
    for sample in samples:
        task = per_task.setdefault(sample["workload"], {})
        key = sample.get("signature", "unclassified")
        task[key] = task.get(key, 0) + 1
    for entry in classes + signatures:
        entry.pop("requirements")
    return {
        "scope": ATTRIBUTION,
        "counts": {
            "failed_or_error": len(samples),
            "unclassified": sum(s["class"] == "unclassified" for s in samples),
        },
        "classes": classes,
        "signatures": signatures,
        "per_task": dict(sorted(per_task.items())),
        "samples": samples,
    }


def group_label(result):
    if result["configuration"]["model"] == "historical-reference":
        return "reference-patch"
    if "strategy" in result["configuration"]["options"]:
        return "local-model-iterative"
    return "local-model"


def _grouped(results):
    groups = {}
    for result in results:
        groups.setdefault(group_label(result), []).append(result)
    return groups


def _rate(results):
    return {
        "passed": sum(r["correctness"]["status"] == "pass" for r in results),
        "samples": len(results),
    }


def _totals(results):
    """Cost of a whole group: every call, token, tool and second counts."""
    totals = {}
    for group, keys in (
        ("work", ("input_tokens", "output_tokens", "model_calls", "tool_calls")),
        ("measurements", ("wall_seconds", "inference_seconds", "tool_seconds")),
    ):
        for key in keys:
            values = [r[group][key] for r in results if r[group][key] is not None]
            totals[key] = {
                "total": round(sum(values), 3),
                "missing": len(results) - len(values),
            }
    ram = [r["measurements"]["peak_ram_bytes"] for r in results]
    totals["peak_ram_bytes_max"] = max((v for v in ram if v is not None), default=None)
    return totals


def report(results, cold):
    """Per-split and per-task pass rates plus total cost, warm and cold."""
    groups, cold_groups = _grouped(results), _grouped(cold)
    tasks = {}
    for label, members in groups.items():
        for result in members:
            entry = tasks.setdefault(
                result["task"]["id"], {"split": result["protocol"]["split"]}
            )
            entry.setdefault(label, []).append(result["correctness"]["status"])
    for label, members in cold_groups.items():
        for result in members:
            entry = tasks[result["task"]["id"]]
            entry.setdefault(label + "-cold", []).append(
                result["correctness"]["status"]
            )
    per_task_summary = {}
    for label, members in groups.items():
        by_task = {}
        for result in members:
            by_task.setdefault(result["task"]["id"], []).append(result)
        per_task_summary[label] = {
            task: summarize(runs) for task, runs in sorted(by_task.items())
        }
    return {
        "groups": {
            label: {
                "all": _rate(members),
                **{
                    split: _rate(
                        [r for r in members if r["protocol"]["split"] == split]
                    )
                    for split in ("development", "held-out")
                },
                "cold": _rate(cold_groups.get(label, [])),
                "tasks_solved": sorted(
                    {
                        r["task"]["id"]
                        for r in members
                        if r["correctness"]["status"] == "pass"
                    }
                ),
                "totals": _totals(members),
            }
            for label, members in groups.items()
        },
        "tasks": dict(sorted(tasks.items())),
        "summaries": per_task_summary,
    }


def _rows(path):
    return [json.loads(line) for line in path.read_text().splitlines() if line]


def finalize(output):
    """Report, failure taxonomy and manifest from the retained runs alone."""
    output = Path(output).resolve()
    results = _rows(output / "results.jsonl")
    cold = json.loads((output / "cold-results.json").read_text())
    baseline = json.loads((ROOT / "configurations/local-baselines-v1.json").read_text())
    atomic_json(output / "report.json", report(results, cold))
    atomic_json(output / "failures.json", taxonomy(output))
    everything = results + cold
    atomic_json(
        output / "manifest.json",
        {
            "schema_version": 1,
            "results_sha256": digest(results),
            "cold_sha256": digest(cold),
            "warm_repeats": max(r["protocol"]["repeat"] for r in everything),
            "baseline_hardware_drift": any(
                r["hardware"] != baseline["hardware"] for r in everything
            ),
            "sourceRevision": sorted(
                {
                    r["configuration"]["options"]["convention_sourceRevision"]
                    for r in everything
                }
            ),
            "tasks": {
                i: digest(load_task(i))
                for i in sorted({r["task"]["id"] for r in everything})
            },
        },
    )


async def experiment(output, only=None, warm=WARM_REPEATS):
    output = output.resolve()
    if output.exists():
        raise ValueError("Choose a new evidence directory")
    ids = [i for i in task_ids() if not only or i in only]
    hardware, software = hardware_profile(), software_identity()
    manifest = json.loads((ROOT / "configurations/local-baselines-v1.json").read_text())
    local = replace(
        AgentConfig(**manifest["profiles"]["medium-q4-gpu"]),
        context_size=8192,
        max_output_tokens=512,
    )
    validate_manifest(asdict(local), *inventory())
    allowed = {p["model"] for p in manifest["profiles"].values()}
    reference = AgentConfig(
        model="historical-reference", context_size=8192, max_output_tokens=512
    )
    groups, cold = {}, []
    conventions = {}
    for label, profile, feedback, repeats in (
        ("reference-patch", reference, None, 1),
        ("local-model", local, None, warm + 1),
        ("local-model-iterative", local, Feedback(require_passing_check), warm + 1),
    ):
        await asyncio.to_thread(unload_experiment_models, allowed)
        groups[label] = []
        for task_id in ids:
            fixture = CORPUS / task_id / "workspace"
            conventions.setdefault(task_id, resolve_conventions(fixture))
            for repeat in range(repeats):
                result = await corpus_run(
                    task_id,
                    reference_adapter(task_id)
                    if label == "reference-patch"
                    else OllamaAdapter(),
                    replace(profile, seed=repeat),
                    output / "runs",
                    repeat=repeat,
                    hardware=hardware,
                    software=software,
                    conventions=conventions[task_id],
                    feedback=feedback,
                )
                # The reference replay is deterministic: its one run is its sample.
                if repeat == 0 and repeats > 1:
                    cold.append(result)
                else:
                    groups[label].append(result)
                print(
                    canonical(
                        {
                            "group": label,
                            "task": task_id,
                            "repeat": repeat,
                            "status": result["correctness"]["status"],
                        }
                    ),
                    flush=True,
                )
    await asyncio.to_thread(unload_experiment_models, allowed)
    results = [r for group in groups.values() for r in group]
    output.mkdir(parents=True, exist_ok=True)
    (output / "results.jsonl").write_text("".join(canonical(r) + "\n" for r in results))
    atomic_json(output / "cold-results.json", cold)
    finalize(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--task", action="append")
    parser.add_argument("--warm", type=int, default=WARM_REPEATS)
    parser.add_argument(
        "--finalize", action="store_true", help="rebuild reports from retained runs"
    )
    args = parser.parse_args()
    if args.finalize:
        finalize(args.output)
    else:
        asyncio.run(experiment(args.output, args.task, args.warm))


if __name__ == "__main__":
    main()
