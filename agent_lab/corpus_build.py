"""Build corpus tasks from historical CPython fix commits.

    uv run --locked python -m agent_lab.corpus_build \\
        --cpython <3.14 clone> --spec benchmarks/repositories/corpus-v1.json

The spec lists each task's fix commit, category, capabilities and the issue
statement written for candidates. The builder snapshots the exact parent
revision, keeps the accepted patch and fix-commit tests hidden, and derives the
fail-to-pass and pass-to-pass sets by running the hidden tests twice against the
pre-fix and the fixed source in the offline sandbox. Tasks whose historical
tests do not separate the two revisions deterministically are rejected.
"""

import argparse
import asyncio
import hashlib
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

from agent_lab.corpus import CATEGORIES, CORPUS, SPLITS, leakage_report, run_tests
from agent_lab.experiments import canonical

REPOSITORY = "https://github.com/python/cpython"
INSTRUCTION_FILES = ("AGENTS.md", "CLAUDE.md", ".github/copilot-instructions.md")
SPEC = CORPUS.parent / "corpus-v1.json"


def git(clone, *args, text=True):
    return subprocess.run(
        ["git", "-C", str(clone), *args],
        capture_output=True,
        text=text,
        check=True,
    ).stdout


def commit_files(clone, fix):
    names = git(clone, "diff", "--name-only", f"{fix}^", fix).split()
    source = [
        n
        for n in names
        if n.startswith("Lib/") and not n.startswith("Lib/test/") and n.endswith(".py")
    ]
    tests = [n for n in names if n.startswith("Lib/test/test_") and n.endswith(".py")]
    rest = set(names) - set(source) - set(tests)
    if (
        not source
        or len(tests) != 1
        or any(not n.startswith("Misc/NEWS.d/") for n in rest)
    ):
        raise ValueError(f"{fix}: needs Lib source plus one Lib/test/test_*.py file")
    return source, tests[0]


def layout(clone, revision, source):
    """Workspace source files (relative to Lib/) and the dotted modules changed."""
    tops = {Path(n).relative_to("Lib").parts[0] for n in source}
    if len(tops) != 1:
        raise ValueError("Fix spans several top-level modules")
    (top,) = tops
    if top.endswith(".py"):
        files = [top]
    else:
        files = [
            Path(n).relative_to("Lib").as_posix()
            for n in git(
                clone, "ls-tree", "-r", "--name-only", revision, f"Lib/{top}"
            ).split()
            if n.endswith(".py")
        ]
    modules = []
    for name in source:
        parts = list(Path(name).relative_to("Lib").with_suffix("").parts)
        if parts[-1] == "__init__":
            parts.pop()
        modules.append(".".join(parts))
    return files, sorted(set(modules))


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def snapshot(clone, revision, files, target):
    for name in files:
        write(target / name, git(clone, "show", f"{revision}:Lib/{name}", text=False))


def stable(runs):
    first = runs[0].get("outcomes")
    if first is None or any(r.get("outcomes") != first for r in runs):
        return None
    return first


async def measure(clone, fix, *, attempts=2):
    """Historical test sets, or a reason the fix commit is unusable."""
    parent = git(clone, "rev-parse", f"{fix}^").strip()
    source, test = commit_files(clone, fix)
    files, modules = layout(clone, parent, source)
    with tempfile.TemporaryDirectory(prefix="corpus-build-") as directory:
        root = Path(directory)
        snapshot(clone, parent, files, root / "before")
        snapshot(clone, fix, files, root / "after")
        write(root / "hidden.py", git(clone, "show", f"{fix}:{test}", text=False))
        write(root / "visible.py", git(clone, "show", f"{parent}:{test}", text=False))
        runs = {}
        for label, src, tests in (
            ("hidden_before", "before", "hidden.py"),
            ("hidden_after", "after", "hidden.py"),
            ("visible_before", "before", "visible.py"),
            ("visible_after", "after", "visible.py"),
        ):
            runs[label] = stable(
                [
                    await run_tests(root / src, root / tests, modules)
                    for _ in range(attempts)
                ]
            )
            if runs[label] is None:
                return {"error": f"{label}: unstable or no outcomes"}
    before, after = runs["hidden_before"], runs["hidden_after"]
    fail_to_pass = sorted(
        t for t, o in after.items() if o == "pass" and before.get(t) != "pass"
    )
    pass_to_pass = sorted(
        t for t, o in after.items() if o == "pass" and before.get(t) == "pass"
    )
    visible = sorted(
        t
        for t, o in runs["visible_before"].items()
        if o == "pass" and runs["visible_after"].get(t) == "pass"
    )
    if not fail_to_pass:
        return {"error": "historical tests do not fail before the fix"}
    return {
        "parent": parent,
        "source": source,
        "test": test,
        "files": files,
        "modules": modules,
        "fail_to_pass": fail_to_pass,
        "pass_to_pass": pass_to_pass,
        "visible_passing": visible,
    }


def _sha(data):
    return hashlib.sha256(data).hexdigest()


def difficulty(patch, files):
    changed = sum(
        1
        for line in patch.splitlines()
        if line[:1] in "+-" and not line.startswith(("+++", "---"))
    )
    size = "small" if changed <= 8 else "medium" if changed <= 30 else "large"
    return size, {"changed_source_lines": changed, "workspace_source_files": files}


async def build(clone, entry):
    if entry["split"] not in SPLITS or entry["category"] not in CATEGORIES:
        raise ValueError(f"{entry['id']}: unknown split or category")
    fix = git(clone, "rev-parse", entry["fix_commit"]).strip()
    measured = await measure(clone, fix)
    if "error" in measured:
        raise ValueError(f"{entry['id']}: {measured['error']}")
    parent, files = measured["parent"], measured["files"]
    root = CORPUS / entry["id"]
    if root.exists():
        shutil.rmtree(root)
    snapshot(clone, parent, files, root / "workspace/src")
    test_name = Path(measured["test"]).name
    write(
        root / "workspace/tests" / test_name,
        git(clone, "show", f"{parent}:{measured['test']}", text=False),
    )
    write(
        root / "hidden" / test_name,
        git(clone, "show", f"{fix}:{measured['test']}", text=False),
    )
    instructions = []
    for name in INSTRUCTION_FILES:
        try:
            data = git(clone, "show", f"{parent}:{name}", text=False)
        except subprocess.CalledProcessError:
            continue
        write(root / "workspace" / name, data)
        instructions.append(name)
    source_patch = git(clone, "diff", parent, fix, "--", *measured["source"])
    patch = git(clone, "diff", parent, fix, "--", *measured["source"], measured["test"])
    write(root / "hidden/reference.patch", patch.encode())
    write(
        root / "hidden/expected.json",
        (
            canonical(
                {
                    k: measured[k]
                    for k in ("fail_to_pass", "pass_to_pass", "visible_passing")
                }
            )
            + "\n"
        ).encode(),
    )
    editable = sorted(
        "src/" + Path(n).relative_to("Lib").as_posix() for n in measured["source"]
    )
    level, metrics = difficulty(source_patch, len(files))
    hunks = source_patch.count("\n@@ ") + source_patch.startswith("@@ ")
    structural = {"localization"}
    if len(files) > 1:
        structural.add("package-navigation")
    if hunks > 1:
        structural.add("multi-hunk-edit")
    metrics["source_hunks"] = hunks
    subject = git(clone, "log", "-1", "--format=%s%n%cI", fix).splitlines()

    def hashes(area):
        return {
            p.relative_to(root / area).as_posix(): _sha(p.read_bytes())
            for p in sorted((root / area).rglob("*"))
            if p.is_file()
        }

    manifest = {
        "schema_version": 1,
        "id": entry["id"],
        "version": 1,
        "split": entry["split"],
        "category": entry["category"],
        "capabilities": sorted(set(entry["capabilities"]) | structural),
        "difficulty": level,
        "difficulty_metrics": metrics,
        "checker": "historical-tests-v1",
        "statement": entry["statement"],
        "source_root": "src",
        "modules": measured["modules"],
        "editable": editable,
        "visible_tests": "tests/" + test_name,
        "hidden_tests": test_name,
        "instructions": {
            "repository_local": instructions,
            "note": "Recorded from the source revision; none means the repository "
            "had no agent instruction files at that commit.",
        },
        "provenance": {
            "source_repository": REPOSITORY,
            "branch": "3.14",
            "source_commit": parent,
            "fix_commit": fix,
            "fix_subject": subject[0],
            "fix_committed": subject[1],
            "issue": entry["issue"],
            "license": "PSF-2.0 (see ../LICENSE)",
            "fixed": {
                "src/" + Path(n).relative_to("Lib").as_posix(): _sha(
                    git(clone, "show", f"{fix}:{n}", text=False)
                )
                for n in measured["source"]
            },
            "tests": {
                "fail_to_pass": len(measured["fail_to_pass"]),
                "pass_to_pass": len(measured["pass_to_pass"]),
                "visible_passing": len(measured["visible_passing"]),
            },
        },
        "workspace": hashes("workspace"),
        "hidden": hashes("hidden"),
    }
    (root / "manifest.json").write_text(
        json.dumps(manifest, indent=2, sort_keys=True) + "\n"
    )
    leakage = leakage_report(entry["id"])
    if leakage["status"] != "pass":
        raise ValueError(f"{entry['id']}: answer leakage {leakage}")
    return manifest


async def main_async(args):
    spec = json.loads(args.spec.read_text())
    for entry in spec["tasks"]:
        if args.only and entry["id"] not in args.only:
            continue
        manifest = await build(args.cpython, entry)
        print(
            canonical({"id": manifest["id"], **manifest["provenance"]["tests"]}),
            flush=True,
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cpython", type=Path, required=True)
    parser.add_argument("--spec", type=Path, default=SPEC)
    parser.add_argument("--only", action="append")
    asyncio.run(main_async(parser.parse_args()))


if __name__ == "__main__":
    main()
