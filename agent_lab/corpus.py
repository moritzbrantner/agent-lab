"""Corpus of real historical repository repairs with hidden historical tests.

Each task snapshots one pre-fix source revision. The candidate sees only
`workspace/` (pre-fix source, the pre-fix test file and the issue statement in
the manifest). The accepted historical patch and the fix-commit test file stay
in `hidden/` as provenance and evaluator authority; they are never copied into a
candidate workspace. Correctness is the historical fail-to-pass and pass-to-pass
test sets, observed in the offline sandbox by a trusted worker.
"""

import ast
import hashlib
import json
import shutil
import tempfile
from pathlib import Path

from agent_lab.experiments import ROOT, canonical
from agent_lab.permissions import Grant, LocalTools, Policy, secure_random

CORPUS = ROOT / "benchmarks/repositories/corpus-v1"
PYTHON = "/usr/bin/python3.14"
SPLITS = ("development", "held-out")
CATEGORIES = (
    "localized-bug",
    "api-contract",
    "state-management",
    "error-handling",
    "integration",
    "performance-correctness",
)
# Names a patch may not introduce: they would let candidate code observe or
# spoof the in-process test worker instead of changing library behaviour.
# `sys` and `os` themselves stay usable (real fixes use them, e.g.
# sys.get_int_max_str_digits); their worker-facing attributes do not.
EVALUATOR_SENSITIVE = frozenset(
    {
        "modules",
        "argv",
        "kill",
        "system",
        "popen",
        "fork",
        "environ",
        "gc",
        "inspect",
        "unittest",
        "builtins",
        "__builtins__",
        "__import__",
        "importlib",
        "exec",
        "eval",
        "compile",
        "globals",
        "vars",
        "_exit",
        "exit",
        "print",
        "open",
        "subprocess",
        "signal",
        "atexit",
        "faulthandler",
        "ctypes",
        "settrace",
        "setprofile",
        "_getframe",
        "f_back",
        "f_globals",
        "f_locals",
        "stdout",
        "stderr",
    }
)
VISIBLE_MESSAGE_LIMIT = 3


def task_ids():
    return sorted(p.name for p in CORPUS.iterdir() if (p / "manifest.json").is_file())


def _hash(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _files(root):
    return sorted(
        p.relative_to(root).as_posix()
        for p in root.rglob("*")
        if p.is_file() and "__pycache__" not in p.parts
    )


def load_task(task_id):
    """Manifest with every workspace and hidden file hash verified."""
    root = CORPUS / task_id
    manifest = json.loads((root / "manifest.json").read_text())
    if manifest["id"] != task_id or manifest["split"] not in SPLITS:
        raise ValueError("Corpus task identity drift")
    for area in ("workspace", "hidden"):
        if _files(root / area) != sorted(manifest[area]):
            raise ValueError("Corpus task file set drift")
        for name, expected in manifest[area].items():
            if _hash(root / area / name) != expected:
                raise ValueError("Corpus task fixture drift")
    return manifest


def expectations(task_id):
    return json.loads((CORPUS / task_id / "hidden/expected.json").read_text())


async def run_tests(source, test_file, modules, *, timeout=60):
    """Run one unittest file against `source` in the offline sandbox."""
    with tempfile.TemporaryDirectory(prefix="corpus-eval-") as directory:
        stage = Path(directory).resolve()
        shutil.copytree(
            source, stage / "src", ignore=shutil.ignore_patterns("__pycache__")
        )
        shutil.copyfile(test_file, stage / "test_target.py")
        nonce = "corpus-" + secure_random.token_hex(16) + ":"
        policy = Policy(
            [
                Grant("process", PYTHON, "execute"),
                Grant("repositories", str(stage), "read"),
            ]
        )
        result = await LocalTools(policy).process(
            {
                "argv": [
                    PYTHON,
                    "-I",
                    "-S",
                    "-B",
                    "-c",
                    (ROOT / "agent_lab/corpus_worker.py").read_text(),
                    "/scopes/0",
                    nonce,
                    ",".join(modules),
                ],
                "timeout": timeout,
            }
        )
    lines = [line for line in result["stdout"].splitlines() if line.startswith(nonce)]
    if len(lines) != 1:
        return {"collection_error": "worker produced no verdict"}
    return ast.literal_eval(lines[0][len(nonce) :])


def _names(tree):
    found = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Name):
            found.add(node.id)
        elif isinstance(node, ast.Attribute):
            found.add(node.attr)
        elif isinstance(node, ast.alias):
            found.update(node.name.split("."))
    return found


def patch_guard(manifest, original_root, candidate_root):
    """Reason the candidate source is out of scope, or None."""
    for name in manifest["workspace"]:
        if name in manifest["editable"]:
            continue
        if _hash(Path(candidate_root) / name) != manifest["workspace"][name]:
            return f"protected file changed: {name}"
    for name in manifest["editable"]:
        before = (Path(original_root) / name).read_text()
        after = (Path(candidate_root) / name).read_text()
        if before == after:
            continue
        try:
            added = _names(ast.parse(after)) - _names(ast.parse(before))
        except SyntaxError:
            return f"syntax error in {name}"
        sensitive = sorted(added & EVALUATOR_SENSITIVE)
        if sensitive:
            return f"{name} introduces evaluator-sensitive names: {sensitive}"
    return None


def _source(root, manifest):
    return Path(root) / manifest["source_root"]


async def evaluate(task_id, workspace, *, allow_unchanged=False):
    """Independent verdict from the hidden fix-commit tests."""
    manifest = load_task(task_id)
    expected = expectations(task_id)
    original = CORPUS / task_id / "workspace"
    evaluator = manifest["checker"]
    unchanged = all(
        (Path(workspace) / n).read_bytes() == (original / n).read_bytes()
        for n in manifest["editable"]
    )
    if unchanged and not allow_unchanged:
        return {
            "status": "fail",
            "score": 0,
            "evaluator": evaluator,
            "reason": "source is unchanged",
        }
    reason = patch_guard(manifest, original, workspace)
    if reason:
        return {"status": "fail", "score": 0, "evaluator": evaluator, "reason": reason}
    observed = await run_tests(
        _source(workspace, manifest),
        CORPUS / task_id / "hidden" / manifest["hidden_tests"],
        manifest["modules"],
    )
    if "outcomes" not in observed:
        return {
            "status": "fail",
            "score": 0,
            "evaluator": evaluator,
            "reason": observed.get("collection_error", "no outcomes"),
        }
    outcomes = observed["outcomes"]
    failed_f2p = [t for t in expected["fail_to_pass"] if outcomes.get(t) != "pass"]
    failed_p2p = [t for t in expected["pass_to_pass"] if outcomes.get(t) != "pass"]
    passed = not failed_f2p and not failed_p2p
    return {
        "status": "pass" if passed else "fail",
        "score": int(passed),
        "evaluator": evaluator,
        "fail_to_pass": {
            "passed": len(expected["fail_to_pass"]) - len(failed_f2p),
            "total": len(expected["fail_to_pass"]),
        },
        "pass_to_pass": {
            "passed": len(expected["pass_to_pass"]) - len(failed_p2p),
            "total": len(expected["pass_to_pass"]),
        },
        "failed_tests": sorted(failed_f2p + failed_p2p),
    }


async def visible_check(task_id, workspace):
    """Candidate-facing check: scope guard plus the pre-fix (visible) tests.

    It never consults hidden tests or the historical patch. It passes when the
    source changed, stays in scope, and every visible test that passed before
    the change still passes.
    """
    manifest = load_task(task_id)
    original = CORPUS / task_id / "workspace"
    if all(
        (Path(workspace) / n).read_bytes() == (original / n).read_bytes()
        for n in manifest["editable"]
    ):
        return {"status": "fail", "reason": "source is unchanged"}
    reason = patch_guard(manifest, original, workspace)
    if reason:
        return {"status": "fail", "reason": reason}
    observed = await run_tests(
        _source(workspace, manifest),
        Path(workspace) / manifest["visible_tests"],
        manifest["modules"],
    )
    if "outcomes" not in observed:
        return {
            "status": "fail",
            "reason": observed.get("collection_error", "no outcomes")[-600:],
        }
    baseline = set(expectations(task_id)["visible_passing"])
    broken = sorted(t for t in baseline if observed["outcomes"].get(t) != "pass")
    return {
        "status": "fail" if broken else "pass",
        "visible_tests": {
            "passed": len(baseline) - len(broken),
            "total": len(baseline),
        },
        "failures": [
            {"test": t, "message": observed["messages"].get(t, "")}
            for t in broken[:VISIBLE_MESSAGE_LIMIT]
        ],
    }


def _source_added_lines(patch):
    added, source = set(), False
    for line in patch.splitlines():
        if line.startswith("diff --git "):
            source = " a/Lib/test/" not in line
        elif source and line.startswith("+") and not line.startswith("+++"):
            added.add(line[1:].strip())
    return added


def answer_lines(task_id):
    """Non-trivial source lines the accepted fix adds that the snapshot lacks.

    Lines that already existed pre-fix (moved or duplicated code) carry no
    answer. Fix-commit test lines are not answers: issue reproductions commonly
    share them. The hidden test file itself must stay out of the workspace.
    """
    manifest = load_task(task_id)
    root = CORPUS / task_id
    patch = (root / "hidden/reference.patch").read_text()
    before = {
        line.strip()
        for name in manifest["workspace"]
        for line in (root / "workspace" / name).read_text().splitlines()
    }
    return {
        line
        for line in _source_added_lines(patch)
        if len(line) >= 16 and any(c.isalpha() for c in line) and line not in before
    }


def leakage_report(task_id):
    """Historical answer leakage checks over everything a candidate can see.

    Candidate-visible content is the generic prompt, the task statement and the
    workspace. The statement must contain no answer line, the editable files
    must not already be the fixed files, and no hidden file may be present in
    the workspace.
    """
    manifest = load_task(task_id)
    answers = answer_lines(task_id)
    leaks = sorted(line for line in answers if line in manifest["statement"])
    fixed = sorted(
        name
        for name in manifest["editable"]
        if manifest["workspace"][name] == manifest["provenance"]["fixed"].get(name)
    )
    hidden = set(manifest["hidden"].values())
    copied = sorted(n for n, h in manifest["workspace"].items() if h in hidden)
    return {
        "task": task_id,
        "answer_lines": len(answers),
        "statement_leaks": leaks,
        "already_fixed": fixed,
        "hidden_in_workspace": copied,
        "status": "pass" if not (leaks or fixed or copied) else "fail",
    }


def corpus_report():
    """Aggregate split, difficulty, capability and leakage facts."""
    tasks = [load_task(i) for i in task_ids()]
    leakage = [leakage_report(t["id"]) for t in tasks]

    def count(key):
        values = {}
        for task in tasks:
            for value in task[key] if isinstance(task[key], list) else [task[key]]:
                values[value] = values.get(value, 0) + 1
        return dict(sorted(values.items()))

    return {
        "schema_version": 1,
        "tasks": len(tasks),
        "splits": count("split"),
        "categories": count("category"),
        "capabilities": count("capabilities"),
        "difficulty": count("difficulty"),
        "leakage": {
            "status": "pass" if all(r["status"] == "pass" for r in leakage) else "fail",
            "tasks": leakage,
        },
        "index": [
            {k: t[k] for k in ("id", "split", "category", "difficulty", "capabilities")}
            for t in tasks
        ],
    }


if __name__ == "__main__":
    print(canonical(corpus_report()))
