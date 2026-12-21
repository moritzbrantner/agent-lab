# Historical repository workloads

The first fixture snapshots agent-lab's real runtime at commit
`59fe67036e5a233931fd791c649033d5c090c912`, before the unknown-usage repair in
`ccd509fc658abc7816a7716160dc8f8c038af426`. The manifest identifies the source
repository/path/commit and every immutable fixture file. `AGENTS.md` restricts the
repair to adapter-request exception accounting and names the parent-owned check.

The controller resolves the live shared convention stack through coding-tooling,
reads every resolved file and records sourceRevision/hash references. It also reads
local AGENTS/CLAUDE instructions. Missing tooling/registry produces an explicit
setup error; shared text is never copied into the fixture or evidence. The fixture's
Python requirement matches the canonical pinned environment.

Agents get scoped read, bounded exact replacement and protected check tools. They
cannot edit instructions, tests or evaluator code. Before executing a candidate,
the parent checks that all AST outside the single reviewed exception-handling seam
is unchanged; the new handler permits only null token assignments and re-raise.
This intentionally narrow historical workload accepts a chained assignment or two
assignments, rather than arbitrary generated code. It prevents candidate code from
spoofing the behavioral observation worker.

An offline read-only sandbox observes first/later unknown completion, cancellation,
known successful response and known tool failure. The parent compares observations
to independently held expected properties. The original snapshot fails; the repair
passes. No candidate-defined test exit code is treated as correctness. The patch,
original-source provenance, live-policy references, permissions, verification and
resource results remain inspectable.

Run `uv run --locked python -m agent_lab.repository_experiment --output .runs/new`.
Five warm repeats plus separate cold runs compare a clearly labelled reference
fixture agent and the pinned local coding model. The retained reference succeeds;
the local model fails this workload. Public historical source is explicitly retained
in private trace sidecars for replay; replay substitutes recorded tool outputs,
while immutable patch artifacts and independent checks preserve the coding result.
Generated source fixtures/evidence are excluded from repository formatters to keep
the original Git snapshot and measured patches immutable.

## Iterative strategy (`iterative-v1`)

`repository_experiment` now runs three groups on the same versioned fixture:
the reference fixture agent, the local model with the one-shot reference strategy
(configuration and run identity unchanged), and the local model with
`Feedback(require_passing_check)` (`options.strategy =
runtime-check-feedback-v1`). The iterative strategy returns existing runtime-check
verdicts (see [runtime](runtime.md#strategies)) and only accepts completion after
a passing `check_patch` that follows the last successful edit. Budgets are the
same: 8 steps, 2 retries, 16 tool calls, 512 output tokens. `check_patch` is still
the only correctness authority and runs independently after the agent.
`verification.json` lists the feedback each run received.

Retained result ([report](../evidence/repository/iterative-v1/report.json),
qwen2.5-coder:7b, 5 warm repeats each, all repeats identical):

| Strategy | Passed | Model calls | Input tokens | Generated | Tool calls | Wall s | Peak RAM |
| --- | --- | --- | --- | --- | --- | --- | --- |
| reference fixture | 5/5 | 4 | 0 | 0 | 3 | 0.4 | 86 MB |
| local one-shot | 0/5 | 1 | 293 | 275 | 0 | 4.2 | 916 MB |
| local iterative | 0/5 | 8 | 31712 | 1363 | 7 | 26.2 | 1.6 GB |

Negative result, retained. Feedback changes the behaviour: the one-shot run
finishes without any tool; the iterative run reads `runtime.py`, attempts an
edit, runs `check_patch`, and recovers from one cut-off reply. It still fails:
its only edit tries to replace prompt text that is not in `runtime.py`
("Replacement must match exactly once"), after which it re-reads the file until
the step budget is exhausted. The next observable failure is edit targeting
(tool-arguments/edit-quality), not premature completion. The baseline-hardware
check is reported in `manifest.json` (`baseline_hardware_drift`) instead of
refusing the run; all three groups ran on the same measured hardware.
