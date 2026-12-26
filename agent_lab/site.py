"""Export what the site shows from the retained evidence.

Every number is counted or judged by the code that owns it: samples by `summarize`,
pairs by `compare`, failures and release targets by their retained reports. Prompts,
replies, traces, patches and machine identities stay out of the export.
"""

import argparse
import json
from pathlib import Path

from agent_lab.corpus_experiment import group_label
from agent_lab.experiments import ROOT, compare, summarize
from agent_lab.trace import atomic_json

EVIDENCE = ROOT / "evidence"
CORPUS = ROOT / "benchmarks/repositories/corpus-v1"
COSTS = ("generated_tokens", "input_tokens", "model_calls", "tool_calls")
RESOURCES = ("wall_seconds", "peak_ram_bytes", "peak_vram_bytes")
METRICS = ("generated_tokens", "wall_seconds", "peak_ram_bytes")
# The evidence has no clock. This is the day each bundle was added to the repository.
RECORDED = {
    "baselines/local-v1": "2026-09-29",
    "capabilities/local-v1": "2026-09-30",
    "context/local-v1": "2026-09-30",
    "corpus/local-v1": "2026-12-21",
    "distillation/local-v1": "2026-09-30",
    "generation/local-v1": "2026-09-30",
    "improvement/local-v1": "2026-09-30",
    "inference/local-v1": "2026-09-30",
    "learning/local-v1": "2026-09-30",
    "release/local-v1": "2026-09-30",
    "repository/iterative-v1": "2026-12-21",
    "routing/local-v1": "2026-09-30",
}


def _json(path):
    return json.loads(path.read_text())


def _rows(bundle):
    lines = (EVIDENCE / bundle / "results.jsonl").read_text().splitlines()
    return [json.loads(line) for line in lines]


def model_name(result):
    """The model that answered, or every model a composite configuration may use."""
    configuration = result["configuration"]
    routed = configuration.get("options", {}).get("models", {})
    used = configuration.get("schedule") or list(routed.values()) or [configuration]
    names = [
        f"{entry['model'].split('-instruct')[0]} {entry['quantization']}"
        for entry in used
        if entry["quantization"] != "none"
    ]
    return " and ".join(dict.fromkeys(names)) or None


def machine(results):
    """Processor, graphics card and memory, without the driver or a machine identity."""
    known = {
        (
            result["hardware"]["cpu"].removesuffix(" 8-Core Processor"),
            result["hardware"]["gpus"][0].split(",")[0],
            round(result["hardware"]["ram_bytes"] / 2**30),
        )
        for result in results
    }
    if len(known) != 1:
        raise ValueError("One section of the site must not mix machines")
    cpu, gpu, ram = known.pop()
    return {"cpu": cpu, "gpu": gpu, "ram_gib": ram}


def summary(results):
    """Passes, errors and mean costs of the repeats of one task and configuration."""
    counted = summarize(results)
    status = [result["correctness"]["status"] for result in results]
    return {
        "task": results[0]["task"]["id"],
        "passed": status.count("pass"),
        "samples": len(results),
        "errors": status.count("error"),
        **{name: counted[name]["mean"] for name in COSTS + RESOURCES},
    }


def verdicts(reference, candidate):
    """What `compare` says about the paired repeats of each task, if they agree."""
    found = {name: set() for name in METRICS}
    for task in dict.fromkeys(result["task"]["id"] for result in reference):
        for name, values in zip(
            METRICS, _paired(reference, candidate, task), strict=True
        ):
            found[name] |= values
    return {
        name: values.pop() if len(values) == 1 else "mixed"
        for name, values in found.items()
    }


def _paired(reference, candidate, task):
    def repeats(results):
        own = [result for result in results if result["task"]["id"] == task]
        return sorted(own, key=lambda result: result["protocol"]["repeat"])

    pairs = zip(repeats(reference), repeats(candidate), strict=True)
    compared = [compare(*pair) for pair in pairs]
    return [{result[name] for result in compared} for name in METRICS]


def _option(name):
    return lambda result: result["configuration"]["options"].get(name)


def _policy(result):
    return result["configuration"]["context_policy"]


def _inference(result):
    configuration = result["configuration"]
    if configuration["context_size"] == 2048:
        return "medium-context-2048"
    if configuration["model"] == "qwen2.5-coder:7b":
        return "medium-q4-gpu"
    placement = "gpu" if configuration["options"]["num_gpu"] else "cpu"
    return f"small-{configuration['quantization'][:2].lower()}-{placement}"


def _routing(result):
    if mode := _option("mode")(result):
        return mode
    strong = result["configuration"]["model"] == "qwen2.5-coder:7b"
    return "single-strong" if strong else "single-cheap"


def _model_or_utility(result):
    return "utility" if result["configuration"]["quantization"] == "none" else "model"


def _attempts(result):
    schedule = result["configuration"]["schedule"]
    return "single" if len(schedule) == 1 else "regenerate"


# Experiment, evidence bundle, tasks (all when empty), how to name a sample's variant,
# and the variants to show. The first one is what the others are compared with.
EXPERIMENTS = (
    (
        "relevant-context",
        "context/local-v1",
        ("retrieve-fact",),
        _policy,
        ("full", "relevance"),
    ),
    (
        "compact-context",
        "context/local-v1",
        ("batch-sum",),
        _policy,
        ("full", "retained"),
    ),
    (
        "helper",
        "capabilities/local-v1",
        (),
        _model_or_utility,
        ("model", "utility"),
    ),
    (
        "distillation",
        "distillation/local-v1",
        (),
        _model_or_utility,
        ("model", "utility"),
    ),
    (
        "runtime-feedback",
        "repository/iterative-v1",
        (),
        group_label,
        ("local-model", "local-model-iterative", "reference-patch"),
    ),
    (
        "routing",
        "routing/local-v1",
        (),
        _routing,
        ("single-strong", "single-cheap", "cheap-first", "role-specialized"),
    ),
    (
        "retries",
        "generation/local-v1",
        (),
        _attempts,
        ("single", "regenerate"),
    ),
    (
        "placement",
        "inference/local-v1",
        (),
        _inference,
        (
            "medium-q4-gpu",
            "medium-context-2048",
            "small-q4-gpu",
            "small-q4-cpu",
            "small-q8-gpu",
        ),
    ),
    (
        "self-improvement",
        "improvement/local-v1",
        (),
        _policy,
        ("full", "relevance"),
    ),
    (
        "fine-tuning",
        "learning/local-v1",
        (),
        _option("adapter"),
        ("untuned", "lora"),
    ),
)
# These two ended in an explicit accept or reject decision of the lab's own guard.
DECISIONS = {
    "self-improvement": ("improvement/local-v1/decision.json", None),
    "fine-tuning": ("learning/local-v1/report.json", "decision"),
}


def experiment(name, bundle, tasks, variant_of, variants):
    results = [
        result for result in _rows(bundle) if not tasks or result["task"]["id"] in tasks
    ]
    if {variant_of(result) for result in results} != set(variants):
        raise ValueError(f"{name} does not show every measured variant")
    groups = {
        variant: [result for result in results if variant_of(result) == variant]
        for variant in variants
    }
    reference = groups[variants[0]]
    shown = []
    for variant, own in groups.items():
        by_task = {}
        for result in own:
            by_task.setdefault(result["task"]["id"], []).append(result)
        shown.append(
            {
                "id": variant,
                "model": model_name(own[0]),
                "tasks": [summary(repeats) for repeats in by_task.values()],
                "verdict": None if own is reference else verdicts(reference, own),
            }
        )
    exported = {
        "id": name,
        "source": f"evidence/{bundle}",
        "recorded": RECORDED[bundle],
        "machine": machine(results),
        "variants": shown,
        "decision": None,
    }
    if name in DECISIONS:
        path, key = DECISIONS[name]
        decision = _json(EVIDENCE / path)
        decision = decision[key] if key else decision
        exported["decision"] = {
            name: decision[name]
            for name in ("status", "unknown_correctness", "correctness_regressions")
        }
    return exported


def _run(run_id):
    return f"evidence/corpus/local-v1/runs/{run_id}"


def _tests(names):
    """Test names without the module the evaluator loads them from."""
    return [name.removeprefix("corpus_tests.") for name in names]


def _last_tool(run_id):
    """Only the name of the tool. What was asked of it stays in the trace."""
    events = _json(ROOT / _run(run_id) / "trace.json")["events"]
    requests = [event for event in events if event["kind"] == "tool_request"]
    return requests[-1]["metadata"]["name"]


def verification(run_id, signature):
    """What the retained check says: was the source changed, and what came of it."""
    after = _json(ROOT / _run(run_id) / "verification.json")["after"]
    reason = after.get("reason")
    changed = reason != "source is unchanged"
    # A refused call ends the run, so it is the last one the run made.
    refused = signature == "rejected-tool-arguments"
    return {
        "run": _run(run_id),
        "changed": changed,
        "problem": reason if changed else None,
        "refused_tool": _last_tool(run_id) if refused else None,
        "failed_tests": _tests(after.get("failed_tests", [])),
        **{
            name: after[name]["passed"] if name in after else None
            for name in ("fail_to_pass", "pass_to_pass")
        },
    }


def repairs():
    """The historical repair corpus: what each strategy solved, and what it spent."""
    results = _rows("corpus/local-v1")
    report = _json(EVIDENCE / "corpus/local-v1/report.json")
    failures = _json(EVIDENCE / "corpus/local-v1/failures.json")
    signatures = {
        sample["run_id"]: sample["signature"] for sample in failures["samples"]
    }
    strategies = ("reference-patch", "local-model", "local-model-iterative")
    outcomes = {}
    failing = {}
    for result in results:
        run_id = result["run_id"]
        before = _json(ROOT / _run(run_id) / "verification.json")["before"]
        failing[result["task"]["id"]] = _tests(before["failed_tests"])
        signature = signatures.get(run_id)
        outcomes.setdefault(result["task"]["id"], {})[group_label(result)] = {
            "status": result["correctness"]["status"],
            "signature": signature,
            **verification(run_id, signature),
            **{name: result["work"][name] for name in COSTS},
            "wall_seconds": result["measurements"]["wall_seconds"],
        }
    tasks = []
    for path in sorted(CORPUS.glob("*/manifest.json")):
        manifest = _json(path)
        provenance = manifest["provenance"]
        tasks.append(
            {
                "id": manifest["id"],
                "title": manifest["statement"].splitlines()[0].strip(),
                "category": manifest["category"],
                "difficulty": manifest["difficulty"],
                "split": manifest["split"],
                "capabilities": manifest["capabilities"],
                "changed_lines": manifest["difficulty_metrics"]["changed_source_lines"],
                "files": manifest["editable"],
                "issue": provenance["issue"],
                "fix_commit": provenance["fix_commit"],
                "fixed_on": provenance["fix_committed"][:10],
                "tests": provenance["tests"],
                "failing_tests": failing[manifest["id"]],
                "outcomes": outcomes[manifest["id"]],
            }
        )
    modelled = [r for r in results if group_label(r) != "reference-patch"]
    model = next(r for r in modelled if group_label(r) == "local-model")
    return {
        "source": "evidence/corpus/local-v1",
        "recorded": RECORDED["corpus/local-v1"],
        "machine": machine(results),
        "model": model_name(model),
        "model_vram_bytes": max(
            result["measurements"]["peak_vram_bytes"] for result in modelled
        ),
        "budget": {
            name: model["configuration"][name]
            for name in (
                "context_size",
                "max_output_tokens",
                "max_steps",
                "max_tool_calls",
            )
        },
        "strategies": [
            {
                "id": strategy,
                "development": report["groups"][strategy]["development"],
                "held_out": report["groups"][strategy]["held-out"],
                "totals": {
                    name: total["total"]
                    for name, total in report["groups"][strategy]["totals"].items()
                    if isinstance(total, dict)
                },
            }
            for strategy in strategies
        ],
        "tasks": tasks,
    }


def failure_report(path, strategy_of):
    """Warm failed samples of one bundle by what was first seen to go wrong."""
    report = _json(EVIDENCE / path)
    warm = [sample for sample in report["samples"] if sample["cohort"] == "warm"]
    signatures = []
    for entry in report["signatures"]:
        own = [s for s in warm if s["signature"] == entry["signature"]]
        counts = {}
        for sample in own:
            strategy = strategy_of(sample)
            counts[strategy] = counts.get(strategy, 0) + 1
        signatures.append(
            {
                "id": entry["signature"],
                "class": entry["class"],
                "description": entry["description"],
                "check": entry["deterministic_check"],
                "handling": entry["handling"],
                "samples": len(own),
                "by_strategy": counts,
                "tasks": sorted({sample["workload"] for sample in own}),
            }
        )
    descriptions = {entry["class"]: entry["description"] for entry in report["classes"]}
    return {
        "source": f"evidence/{path}",
        "failed": len(warm),
        "unclassified": report["counts"]["unclassified"],
        "classes": descriptions,
        "signatures": signatures,
    }


def failures():
    strategy = {
        result["run_id"]: group_label(result) for result in _rows("corpus/local-v1")
    }
    return {
        "repairs": failure_report(
            "corpus/local-v1/failures.json", lambda sample: strategy[sample["run_id"]]
        ),
        "tasks": failure_report(
            "failures/local-v1/report.json", lambda _: "local-model"
        ),
    }


def models():
    """Four local model profiles on the same six small tasks."""
    profiles = _json(ROOT / "configurations/local-baselines-v1.json")["profiles"]
    results = _rows("baselines/local-v1")
    exported = []
    for name, profile in profiles.items():
        own = [
            result
            for result in results
            if all(
                result["configuration"][key] == profile[key]
                for key in ("model", "quantization", "options")
            )
        ]
        tasks = {}
        for result in own:
            tasks.setdefault(result["task"]["id"], []).append(result)
        exported.append(
            {
                "id": name,
                "model": model_name(own[0]),
                "placement": "GPU" if profile["options"]["num_gpu"] else "CPU",
                "tasks": [summary(tasks[task]) for task in sorted(tasks)],
            }
        )
    return {
        "source": "evidence/baselines/local-v1",
        "recorded": RECORDED["baselines/local-v1"],
        "machine": machine(results),
        "profiles": exported,
    }


def release():
    """Every release target with its retained verdict, or that nothing was measured."""
    report = _json(EVIDENCE / "release/local-v1/report.json")
    return {
        "source": "evidence/release/local-v1",
        "recorded": RECORDED["release/local-v1"],
        "status": report["status"],
        "samples": report["samples"],
        "machine": machine(_rows("release/local-v1")),
        "targets": [
            {
                "id": target["id"],
                "description": target["description"],
                "aggregation": target["aggregation"],
                "field": target["field"],
                "operator": target["operator"],
                "limit": target["limit"],
                "required": target["required"],
                "status": target["status"],
                "met": sum(d["status"] == "pass" for d in target["details"]),
                "checked": len(target["details"]),
            }
            for target in report["thresholds"]
        ],
    }


def site_data():
    return {
        "repairs": repairs(),
        "failures": failures(),
        "experiments": [experiment(*entry) for entry in EXPERIMENTS],
        "models": models(),
        "release": release(),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "web/data/site.json")
    path = parser.parse_args().output
    path.parent.mkdir(parents=True, exist_ok=True)
    atomic_json(path, site_data())


if __name__ == "__main__":
    main()
