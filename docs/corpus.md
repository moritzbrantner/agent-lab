# Historical repair corpus (`corpus-v1`)

35 real bug fixes from CPython's 3.14 branch, each a task with the exact pre-fix
source, the upstream issue as the statement and the fix commit's own tests as
evaluator authority. It replaces dependence on the single
[unknown-usage fixture](repository-workloads.md).

## Sources and selection

Fixes come from `python/cpython` branch `3.14` (2025-05 to 2026-12). The sandbox
runs `/usr/bin/python3.14`, so the stdlib modules run under the same minor version
they were written for. A candidate fix changes one pure-Python stdlib module or
package and one `Lib/test/test_*.py` file, plus only NEWS entries. Windows/macOS-only
fixes and modules the sandbox cannot run in isolation (asyncio, multiprocessing,
subprocess, ...) are excluded. Of 233 such commits, 95 had historical tests that
separate the pre-fix and fixed source deterministically. The 35 tasks were picked
from these for category coverage. Several small tasks are fine; padding is not.

`benchmarks/repositories/corpus-v1.json` is the spec: fix commit, category,
capabilities and statement for each task. The statement is the upstream issue title
and body as filed, cut at 2000 characters. `agent_lab.corpus_build` rebuilds a task
from a CPython clone:

```sh
git clone --filter=blob:none --single-branch -b 3.14 https://github.com/python/cpython.git
uv run --locked python -m agent_lab.corpus_build --cpython cpython [--only ID]
```

## Task layout

```
corpus-v1/<id>/manifest.json   provenance, split, category, capabilities, difficulty, hashes
corpus-v1/<id>/workspace/      candidate-visible: src/ at the parent commit, tests/ pre-fix
corpus-v1/<id>/hidden/         reference.patch, fix-commit test file, expected.json
corpus-v1/index.json           split/category/capability counts and leakage (recomputed by tests)
corpus-v1/LICENSE              CPython license for the snapshots
```

The manifest records the source repository, the parent (`source_commit`) and fix
commits, the issue, and the fixed-file hashes. It also lists repository-local agent
instruction files found at the parent commit. CPython had none (`AGENTS.md`,
`CLAUDE.md`, `.github/copilot-instructions.md`), so none are listed. As for the
first fixture, the controller resolves the live shared convention stack and
records its `sourceRevision` and file hashes in each run (`conventions.json`).

## Evaluator

`expected.json` holds the fail-to-pass and pass-to-pass sets. The builder runs the
fix-commit test file twice against the pre-fix source and twice against the fixed
source, inside the offline bubblewrap sandbox. Fail-to-pass tests pass on the fix and
fail before it. Pass-to-pass tests pass on both. A run passes when every test in both
sets passes. A trusted worker (`agent_lab/corpus_worker.py`) imports the candidate
modules from the workspace before anything else can import the installed copies,
and verifies their paths. It reports through `repr` with a per-run nonce, so it
does not depend on the module being repaired.

Candidate code runs in the worker process. A patch guard therefore rejects edits
outside the declared editable files, as well as newly introduced names that could
observe or spoof the worker (`sys.modules`, frame access, `exec`, `print`,
`unittest`, ...). The guard checks only names the patch adds. Each task's
historical fix passes it.

The candidate's `check_patch` is separate from the evaluator. It runs the scope
guard and the pre-fix test file that is visible in the workspace. It passes when the
source changed and every visible test that passes before and after the historical
fix still passes. It never consults hidden tests or the reference patch.

Tests verify these controls for all 35 tasks: the evaluator fails the snapshot and
passes the historical patch, and the visible check accepts that patch.

## Leakage checks

`leakage_report` (and `index.json`) checks, per task:

- the statement contains no non-trivial source line the accepted fix adds that the
  snapshot lacks; this caught a repro line on the first build, which led to scoping
  the check to source lines, since repro code in an issue legitimately matches test
  lines;
- no editable file already equals the fixed file;
- no hidden file is present in the workspace.

Candidate tools read only declared workspace files. Hidden files are never copied
into a run. The 3.14.4 runtime's own stdlib may already contain an older fix, but
the tools cannot read it. Training-data exposure to public CPython history cannot be
ruled out for any model; held-out results should be read with that in mind.

## Splits, difficulty and capabilities

The split was frozen before any optimization. Within each category, ordered by fix
date, every third task is held-out: 25 development and 10 held-out tasks. Categories:
localized bug 9, error handling 7, state management 6, API contract 5, integration
(HTTP client, cookies-to-JavaScript, HTML parsing, IMAP) 5, performance/correctness 3.
The performance tasks use deterministic evidence from the historical tests, not
timing. robotparser checks the number of retained rule lines after 1000 repeated
agents. plistlib checks memory still allocated after the call, via tracemalloc.
configparser checks the `clear()`/`popitem()` behaviour that the linear rewrite
changed.

`difficulty` is derived from the accepted source patch: small up to 8 changed lines,
medium up to 30, large above that. 24 tasks are small, 10 medium and 1 large.
Capabilities combine a domain tag from the spec with structural tags: `localization`
(every task), `package-navigation` (multi-file packages, 7) and `multi-hunk-edit` (12).

## Running the baseline

```sh
heavy --gpu uv run --locked python -m agent_lab.corpus_experiment --output .runs/corpus
```

Three groups run on every task:

- `reference-patch`: the historical hunks replayed through the same tools (positive
  control, one deterministic run);
- `local-model`: one-shot;
- `local-model-iterative`: `Feedback(require_passing_check)`.

Both local groups use the `medium-q4-gpu` profile with the repository workload's
8192-token context and 512-token output, and the same budgets (8 steps, 2 retries,
16 tool calls). Each task gets one cold and one warm repeat: at temperature 0, all
previous repeats were identical. Tools: `search_source` (literal, 20 matches),
`read_source` (line ranges, 120 lines by default, 200 at most), `replace_text`
(exact, unique), `check_patch`. Results use the canonical result and trace
contracts. Each run retains its patch, verification, permissions and conventions;
the workspace is deleted because it is reproducible from fixture plus patch.
`failures.json` classifies every failed sample with the
[failure taxonomy](failures.md), per task and in aggregate.

## Baseline (`evidence/corpus/local-v1`)

qwen2.5-coder:7b; warm repeats are listed below. Cold runs matched warm runs on
every task.

| Group | Development | Held-out | Model calls | Input tokens | Generated | Tool calls | Wall s |
| --- | --- | --- | --- | --- | --- | --- | --- |
| reference patch | 25/25 | 10/10 | 158 | 0 | 0 | 123 | 201 |
| local one-shot | 2/25 | 0/10 | 44 | 54,470 | 10,297 | 111 | 237 |
| local iterative | 2/25 | 0/10 | 268 | 834,259 | 34,734 | 377 | 671 |

Calls, tokens, tool calls and wall time are totals over the 35 warm samples of each
group. Both local strategies solve the same two tasks:
`bdb-clear-shared-line-breaks` and `colorize-fileno-oserror`. Feedback multiplies
cost by about 15× in input tokens but solves nothing more. This is a negative
result, kept as the first corpus-wide baseline.

The [taxonomy](../evidence/corpus/local-v1/failures.json) classifies all 132 failed
samples, with none unclassified:

| Strategy | Signature | Class | Warm samples |
| --- | --- | --- | --- |
| one-shot | rejected-tool-arguments | tool-arguments | 31 |
| one-shot | budget-exhausted-after-edit | verification-recovery | 1 |
| one-shot | truncated-malformed-reply | malformed-output | 1 |
| iterative | edit-target-not-found | tool-arguments | 29 |
| iterative | budget-exhausted-after-edit | verification-recovery | 4 |

The dominant failure is edit targeting, consistent with the single fixture. The
model writes `old` text that does not exist in the file. With feedback, it keeps
searching for that text: 428 of 568 `search_source` calls across failed runs
returned no match. It does read the file in 114 of 132 failed runs, so the failure
is not a lack of context. The next capability slice is to ground edits in text the
model has actually read: line-anchored edits, or returning the nearest matching
lines when a replacement misses. Like the
fixture, a class names the first observable failing stage. It does not establish
that the model cannot do the task.
