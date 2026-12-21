"""Failure taxonomy over retained evidence; reads traces, never reruns inference."""

import argparse
import hashlib
import json
import re
from pathlib import Path

from agent_lab.benchmarks import load_task
from agent_lab.experiments import ROOT, canonical, digest
from agent_lab.trace import load_trace

REPOSITORY_TOOLS = ("read_source", "replace_text", "check_patch")

CLASSES = {
    "instruction-protocol": "Reply violates the stated task or answer protocol.",
    "malformed-output": "Reply cannot be parsed as the structured protocol.",
    "planning": "Tool sequence deviates from the decomposition the task requires.",
    "tool-selection": "Calls an unregistered tool or omits required tool use.",
    "tool-arguments": "Registered tools called in order with wrong arguments.",
    "tool-result-interpretation": "Correct tool results not reflected in the answer.",
    "context-loss": "Information present in context is lost or not selected.",
    "premature-completion": "Finishes before doing the work the task requires.",
    "edit-quality": "Repository edit applied and checked but still rejected.",
    "verification-recovery": "Edits without a passing deterministic check.",
    "reasoning": "Well-formed final answer with a wrong value and no other cause.",
    "harness-runtime": "Evaluator, backend or runtime failure outside the model.",
}

# Signatures are the observable failure modes. `deterministic_check` names an
# existing check that already detects the mode during execution; `handling` is
# what the scaffold currently does with that detection.
SIGNATURES = {
    "truncated-malformed-reply": {
        "class": "malformed-output",
        "description": "Unparsable reply that consumed the whole output budget.",
        "deterministic_check": "agent_lab/backends.py malformed-response parse",
        "handling": "terminal ResponseFailure; no feedback or retry",
    },
    "malformed-reply": {
        "class": "malformed-output",
        "description": "Unparsable reply within the output budget.",
        "deterministic_check": "agent_lab/backends.py malformed-response parse",
        "handling": "terminal ResponseFailure; no feedback or retry",
    },
    "unregistered-tool": {
        "class": "tool-selection",
        "description": "Calls a tool that is not registered for the task.",
        "deterministic_check": "agent_lab/runtime.py unknown-tool check",
        "handling": "terminal RuntimeFailure; no feedback",
    },
    "completed-without-tools": {
        "class": "premature-completion",
        "description": "Completes with zero tool calls although tools are required.",
        "deterministic_check": "registered task tools; check_patch for repositories",
        "handling": "completion accepted without any tool use",
    },
    "unverified-completion": {
        "class": "verification-recovery",
        "description": "Repository run completes without a passing check_patch.",
        "deterministic_check": "check_patch tool",
        "handling": "completion accepted without a passing check",
    },
    "patch-rejected": {
        "class": "edit-quality",
        "description": "Repository edit checked with check_patch and still rejected.",
        "deterministic_check": "check_patch tool",
        "handling": "check result returned to the model",
    },
    "rejected-tool-arguments": {
        "class": "tool-arguments",
        "description": "Repository tool rejected its arguments before any effect.",
        "deterministic_check": "repository tool argument validation",
        "handling": "terminal in the one-shot strategy; feedback when iterative",
    },
    "edit-target-not-found": {
        "class": "tool-arguments",
        "description": "Step or tool budget spent; every edit missed its target text.",
        "deterministic_check": "replace_text exact-match check",
        "handling": "rejection returned to the model; budget ends the run",
    },
    "exploration-without-edit": {
        "class": "planning",
        "description": "Step or tool budget spent reading/searching without an edit.",
        "deterministic_check": None,
        "handling": "budget ends the run",
    },
    "budget-exhausted-after-edit": {
        "class": "verification-recovery",
        "description": "Edited, but no passing check before the budget ran out.",
        "deterministic_check": "check_patch tool",
        "handling": "check result returned to the model; budget ends the run",
    },
    "tool-plan-deviation": {
        "class": "planning",
        "description": "Tool names or count differ from the reference decomposition.",
        "deterministic_check": None,
        "handling": "reference plan is evaluator-only",
    },
    "wrong-tool-arguments": {
        "class": "tool-arguments",
        "description": "Reference tool sequence with different arguments.",
        "deterministic_check": None,
        "handling": "reference plan is evaluator-only",
    },
    "answer-wrapped": {
        "class": "instruction-protocol",
        "description": "Final content contains the exact answer inside a wrapper.",
        "deterministic_check": None,
        "handling": "no declared answer shape is checked at runtime",
    },
    "answer-ignores-tool-result": {
        "class": "tool-result-interpretation",
        "description": "Final answer repeats content drafted before tool results.",
        "deterministic_check": None,
        "handling": "no runtime comparison of answer and tool results",
    },
    "incorrect-synthesis": {
        "class": "tool-result-interpretation",
        "description": "Correct tool calls and results, wrong combined answer.",
        "deterministic_check": None,
        "handling": "no runtime comparison of answer and tool results",
    },
    "answer-form-violation": {
        "class": "instruction-protocol",
        "description": "Final content does not have the declared answer form.",
        "deterministic_check": None,
        "handling": "no declared answer form is checked at runtime",
    },
    "wrong-answer": {
        "class": "reasoning",
        "description": "Well-formed final answer with the wrong value.",
        "deterministic_check": None,
        "handling": "evaluator-only",
    },
}

ATTRIBUTION = (
    "Classes name the first observable failing stage. They do not establish model "
    "incapability: each workload is one prompt and configuration at temperature 0, "
    "so repeats are not independent evidence of capability."
)


def _json(text):
    try:
        return True, json.loads(text)
    except TypeError, ValueError:
        return False, None


def _contains(value, target, root=True):
    if not root and value == target:
        return True
    if isinstance(value, dict):
        return any(_contains(item, target, False) for item in value.values())
    if isinstance(value, list):
        return any(_contains(item, target, False) for item in value)
    return False


def _wrapped(final, expected):
    parsed, value = _json(final)
    ok, target = _json(expected)
    if parsed and ok:
        return _contains(value, target)
    return final != expected and re.search(
        rf"(?<![\w-]){re.escape(expected)}(?!\w)", final
    )


def _same_form(final, expected):
    if re.fullmatch(r"-?\d+", expected):
        return bool(re.fullmatch(r"-?\d+", final.strip()))
    ok, target = _json(expected)
    if ok and isinstance(target, (dict, list)):
        parsed, value = _json(final)
        return parsed and type(value) is type(target)
    return True


def _echoes(content, prompt):
    lines = {line.strip() for line in prompt.splitlines() if len(line.strip()) >= 40}
    return sum(line in content for line in lines) >= 3


def classify(sample, trace, task, verification=None):
    """Classify one failed/error sample from its retained trace payloads."""
    if not trace["replayable"]:
        return {"class": "unclassified", "reason": "trace content not retained"}
    payloads, events = trace["payloads"], trace["events"]

    def of(kind):
        return [
            (e["sequence"], payloads[e["content_ref"]])
            for e in events
            if e["kind"] == kind
        ]

    responses, failures = of("model_response"), of("failure")
    requests = of("model_request")
    prompt = requests[0][1]["messages"][0]["content"] if requests else ""
    if verification is None:
        registered = set(task["tools"])
    else:
        # The runtime records the registry it ran with; corpus runs add tools.
        states = [p["tools"] for _, p in of("state") if "tools" in p]
        registered = set(states[0] if states else REPOSITORY_TOOLS)
    calls = [call for _, response in responses for call in response["calls"]]
    expected = task.get("expected")
    evidence = [seq for seq, _ in responses] + [seq for seq, _ in failures]
    contributing, observed = (
        [],
        {"model_responses": len(responses), "tool_calls": len(calls)},
    )
    if any(response["calls"] and response["content"] for _, response in responses):
        contributing.append("answer-drafted-before-tool-results")

    broken = [(seq, r) for seq, r in responses if r.get("failure")]
    unknown = sorted({call["name"] for call in calls} - registered)
    if broken:
        seq, response = broken[0]
        budget = sample["configuration"]["max_output_tokens"]
        tokens = response.get("output_tokens")
        observed["output_tokens"] = tokens
        observed["max_output_tokens"] = budget
        signature = (
            "truncated-malformed-reply"
            if tokens is not None and tokens >= budget
            else "malformed-reply"
        )
    elif unknown:
        signature = "unregistered-tool"
        observed["unregistered_tools"] = unknown
        observed["registered_tools"] = sorted(registered)
        if expected is not None and any(r["content"] == expected for _, r in responses):
            contributing.append("correct-content-discarded")
    elif failures and responses and verification is not None:
        signature = _repository_failure(sample, failures[-1][1], calls, of)
        if signature is None:
            return {
                "class": "unclassified",
                "reason": "runtime failure without an observable model cause",
                "evidence_events": evidence,
            }
        observed["tool_names"] = [call["name"] for call in calls]
        observed["agent_error"] = failures[-1][1]["category"]
    elif failures or not responses:
        return {
            "class": "unclassified",
            "reason": "runtime failure without an observable model cause in the trace",
            "evidence_events": evidence,
        }
    else:
        final = responses[-1][1]["content"]
        observed["final_content"] = final
        if _echoes(final, prompt):
            contributing.append("echoed-prompt")
        if verification is not None:
            names = [call["name"] for call in calls]
            checks = [
                payload["value"]
                for _, payload in of("tool_result")
                if payload["name"] == "check_patch"
            ]
            observed["tool_names"] = names
            observed["verification"] = verification["after"].get("reason")
            if not calls:
                signature = "completed-without-tools"
            elif not checks or checks[-1].get("status") != "pass":
                signature = "unverified-completion"
            else:
                signature = "patch-rejected"
        else:
            plan = [call for step in task["fixture_plan"] for call in step]
            observed["expected"] = expected
            if registered and not calls:
                signature = "completed-without-tools"
            elif calls and [c["name"] for c in calls] != [c["name"] for c in plan]:
                signature = "tool-plan-deviation"
            elif calls and calls != plan:
                signature = "wrong-tool-arguments"
            elif _wrapped(final, expected):
                signature = "answer-wrapped"
            elif calls and any(
                r["calls"] and r["content"] == final for _, r in responses[:-1]
            ):
                signature = "answer-ignores-tool-result"
            elif calls:
                signature = "incorrect-synthesis"
                observed["tool_results"] = [p["value"] for _, p in of("tool_result")]
            elif not _same_form(final, expected):
                signature = "answer-form-violation"
            else:
                signature = "wrong-answer"
    return {
        "class": SIGNATURES[signature]["class"],
        "signature": signature,
        "contributing": contributing,
        "observed": observed,
        "evidence_events": evidence,
    }


def _repository_failure(sample, failure, calls, of):
    """Signature of a repository run the runtime ended before completion."""
    if failure["category"] in ("ValueError", "KeyError", "TypeError"):
        return "rejected-tool-arguments"
    config = sample["configuration"]
    work = sample["work"]
    if failure["category"] != "RuntimeFailure" or (
        work["model_calls"] < config["max_steps"]
        and work["tool_calls"] < config["max_tool_calls"]
    ):
        return None
    edits = [
        payload["value"]
        for _, payload in of("tool_result")
        if payload["name"] == "replace_text"
    ]
    if any(not (isinstance(v, dict) and "error" in v) for v in edits):
        return "budget-exhausted-after-edit"
    if edits:
        return "edit-target-not-found"
    return "exploration-without-edit"


def _rows(path):
    if path.suffix == ".jsonl":
        return [json.loads(line) for line in path.read_text().splitlines() if line]
    return json.loads(path.read_text())


def _behaviour(trace):
    """Identity of the model's observable replies, ignoring timing."""
    replies = [
        {
            k: v
            for k, v in trace["payloads"][e["content_ref"]].items()
            if k != "measurements"
        }
        for e in trace["events"]
        if e["kind"] == "model_response"
    ]
    return digest(replies)[:16] if trace["replayable"] else None


def collect(bundle, model=None):
    """Classify every failed/error sample retained in one evidence bundle."""
    bundle = Path(bundle)
    cohorts = [("warm", bundle / "results.jsonl")] + [
        ("cold", bundle / name)
        for name in ("cold-results.jsonl", "cold-results.json")
        if (bundle / name).exists()
    ]
    samples = []
    for cohort, path in cohorts:
        for sample in _rows(path):
            status = sample["correctness"]["status"]
            if status == "pass" or (
                model and sample["configuration"]["model"] != model
            ):
                continue
            run = bundle / "runs" / sample["run_id"]
            trace = load_trace(run / "trace.json", artifact_root=run)
            if trace["run_id"] != sample["run_id"]:
                raise ValueError("Failure sample/trace identity drift")
            verification_path = run / "verification.json"
            verification = None
            task = {}
            if verification_path.exists():
                verification = json.loads(verification_path.read_text())
            else:
                task = load_task(sample["protocol"]["split"], sample["task"]["id"])
                if digest(task) != sample["task"]["fixture_hash"]:
                    raise ValueError("Failure sample fixture drift")
            result = classify(sample, trace, task, verification)
            samples.append(
                {
                    "run": run.relative_to(ROOT).as_posix(),
                    "run_id": sample["run_id"],
                    "cohort": cohort,
                    "workload": sample["task"]["id"],
                    "split": sample["protocol"]["split"],
                    "repeat": sample["protocol"]["repeat"],
                    "status": status,
                    "behaviour": _behaviour(trace),
                    **result,
                }
            )
    return samples


def _failed_requirements(release_report):
    requirements = {}
    for threshold in release_report["thresholds"]:
        if not threshold["required"] or threshold["status"] != "fail":
            continue
        for detail in threshold.get("details", []):
            if detail["status"] == "fail" and "workload" in detail:
                requirements.setdefault(detail["workload"], set()).add(threshold["id"])
    return requirements


def _rank(samples, requirements, key):
    groups = {}
    for sample in samples:
        if sample.get(key) is None:
            continue
        group = groups.setdefault(
            sample[key],
            {
                key: sample[key],
                "warm": 0,
                "cold": 0,
                "workloads": set(),
                "behaviours": set(),
            },
        )
        group[sample["cohort"]] += 1
        group["workloads"].add(sample["workload"])
        group["behaviours"].add(sample["behaviour"])
    ranked = []
    for group in groups.values():
        affected = set().union(
            *(requirements.get(w, set()) for w in group["workloads"])
        )
        behaviours = group.pop("behaviours")
        ranked.append(
            {
                **group,
                "workloads": sorted(group["workloads"]),
                "distinct_behaviours": len(behaviours),
                "requirements": sorted(affected),
                "runs": sorted(
                    s["run_id"] for s in samples if s.get(key) == group[key]
                ),
            }
        )
    ranked.sort(key=lambda g: (-g["warm"], -len(g["requirements"]), g[key]))
    return ranked


def failure_report(release_bundle, corroborating=()):
    release_bundle = Path(release_bundle).resolve()
    release = json.loads((release_bundle / "report.json").read_text())
    model = release["configuration"]["model"]
    requirements = _failed_requirements(release)
    samples = collect(release_bundle)
    signatures = _rank(samples, requirements, "signature")
    for entry in signatures:
        entry.update(SIGNATURES[entry["signature"]])
    classes = _rank(samples, requirements, "class")
    for entry in classes:
        entry["description"] = CLASSES[entry["class"]]
    observed = {entry["class"] for entry in classes}
    by_requirement = {}
    for workload, ids in requirements.items():
        for requirement in ids:
            by_requirement.setdefault(requirement, set()).update(
                s["class"] for s in samples if s["workload"] == workload
            )
    slices = sorted(
        (
            {
                "signature": s["signature"],
                "class": s["class"],
                "deterministic_check": s["deterministic_check"],
                "change": "turn the existing check into corrective feedback",
                "requirements": s["requirements"],
                "warm": s["warm"],
            }
            for s in signatures
            # A check exists but terminates or accepts the run instead of
            # returning its verdict; patch-rejected already returns it.
            if s["deterministic_check"] and s["signature"] != "patch-rejected"
        ),
        key=lambda s: (-len(s["requirements"]), -s["warm"], s["signature"]),
    )
    manifest = release_bundle / "manifest.json"
    return {
        "schema_version": 1,
        "scope": ATTRIBUTION,
        "source": {
            "bundle": release_bundle.relative_to(ROOT).as_posix(),
            "manifest_sha256": hashlib.sha256(manifest.read_bytes()).hexdigest(),
            "model": model,
            "release_status": release["status"],
        },
        "taxonomy": {
            name: {
                "description": text,
                "observed": name in observed,
                "signatures": sorted(
                    key for key, value in SIGNATURES.items() if value["class"] == name
                ),
            }
            for name, text in CLASSES.items()
        },
        "counts": {
            "failed_or_error": len(samples),
            "warm": sum(s["cohort"] == "warm" for s in samples),
            "cold": sum(s["cohort"] == "cold" for s in samples),
            "unclassified": sum(s["class"] == "unclassified" for s in samples),
            "distinct_behaviours": len({s["behaviour"] for s in samples}),
        },
        "classes": classes,
        "signatures": signatures,
        "requirements": {k: sorted(v) for k, v in sorted(by_requirement.items())},
        "first_slices": slices,
        "samples": samples,
        "corroborating": [
            {
                "bundle": Path(bundle).resolve().relative_to(ROOT).as_posix(),
                "samples": collect(Path(bundle).resolve(), model),
            }
            for bundle in corroborating
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release", type=Path, required=True)
    parser.add_argument("--corroborating", type=Path, action="append", default=[])
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    report = failure_report(args.release, args.corroborating)
    text = canonical(report)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(text + "\n")
    else:
        print(text)
    unclassified = report["counts"]["unclassified"] + sum(
        s["class"] == "unclassified"
        for c in report["corroborating"]
        for s in c["samples"]
    )
    return 1 if unclassified else 0


if __name__ == "__main__":
    raise SystemExit(main())
