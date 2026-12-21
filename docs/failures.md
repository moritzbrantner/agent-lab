# Release failure taxonomy

`agent_lab.failures` classifies every failed or error sample in a retained
release bundle from its traces, fixtures and verification artifacts. It never
reruns inference. Each sample gets one primary observable failure (a
*signature* inside a *class*), contributing observations, the exact run
directory, and the trace event sequences that support the classification.
Samples whose traces do not retain content, or that fail without an observable
model cause, are reported as `unclassified` with a reason.

```sh
uv run --locked python -m agent_lab.failures \
  --release evidence/release/local-v1 \
  --corroborating evidence/repository/local-v1 \
  --output evidence/failures/local-v1/report.json
```

The command exits 1 if any sample is unclassified. The retained
[report](../evidence/failures/local-v1/report.json) is recomputed by the test
gate.

## Scope of attribution

A class names the first stage where the failure is observable. It does not
establish model incapability. Each workload is one prompt and configuration at
temperature 0, and all repeats of a workload produced identical replies, so the
35 warm and 7 cold failures are 7 distinct behaviours. Whether the 7B model
could do these tasks with different prompting or scaffolding is not tested here.

Classes: instruction-protocol, malformed-output, planning, tool-selection,
tool-arguments, tool-result-interpretation, context-loss, premature-completion,
edit-quality, verification-recovery, reasoning, harness-runtime. Planning,
tool-arguments, context-loss, edit-quality, verification-recovery, reasoning and
harness-runtime have rules or entries but no observed release failures.

## Findings for `local-v1` (qwen2.5-coder:7b)

| Workload | Signature | Class | Failed release requirements |
| --- | --- | --- | --- |
| `sum` | unregistered-tool: calls `sum` with no tools offered; its content `49` was correct | tool-selection | chat-reasoning |
| `held-sum` | answer-form-violation: replies "Not a valid JSON input" | instruction-protocol | chat-reasoning, held-out |
| `sort-records` | answer-wrapped: correct array returned inside `{"records": ...}` | instruction-protocol | tool-reliability |
| `index-changes` | answer-ignores-tool-result: repeats an answer drafted before the tool ran | tool-result-interpretation | tool-reliability |
| `held-batch-sum` | incorrect-synthesis: correct calls and results 13, 5, 11; answers 30 | tool-result-interpretation | held-out |
| `retrieve-fact` | truncated-malformed-reply: unparsable reply at the 256-token output budget | malformed-output | tool-reliability, context-retention |
| `repository-unknown-usage` | completed-without-tools: echoes the instructions, no read, edit or check | premature-completion | coding |

By frequency, instruction-protocol and tool-result-interpretation each cover 10
warm samples across two workloads. Malformed output, premature completion and
tool selection cover 5 each. Four of the seven behaviours draft a final answer in
the same reply that issues tool calls. The corroborating repository bundle shows
the same premature completion on all six of its 7B samples.

## Deterministic checks and first slices

Three signatures are already detected by deterministic checks during execution.
The scaffold then ends or accepts the run instead of giving the model feedback:

1. `truncated-malformed-reply` (tool-reliability, context-retention): the
   backend parse check ends the run with `ResponseFailure`.
2. `completed-without-tools` (coding): completion is accepted with no tool use,
   although the registered tools and `check_patch` give a deterministic verdict.
3. `unregistered-tool` (chat-reasoning): the runtime's unknown-tool check ends
   the run, discarding correct content.

These are the first slices for #51: return the existing check's verdict to the
model as feedback inside the existing step and retry budgets. No threshold,
evaluator or fixture changes. `run(..., feedback=Feedback())` implements them
([runtime](runtime.md#strategies)); the `handling` above describes the one-shot
reference strategy, which is unchanged. Instruction-protocol and tool-result-interpretation
are the most frequent classes, but no check detects them at runtime without the
reference answer. They need a new check, such as a declared answer form or a
comparison of the final answer with retained tool results.

## Repository runs the runtime ends

Corpus runs ([corpus](corpus.md)) can end before completion. A tool can reject its
arguments (`rejected-tool-arguments`; in the one-shot strategy this ends the run),
or the step/tool budget can run out. When the budget runs out, the signature
depends on what the edits did:

- `edit-target-not-found`: every `replace_text` missed its target;
- `exploration-without-edit`: no edit was attempted;
- `budget-exhausted-after-edit`: an edit was applied but no check passed.

The registered tools are read from the run's own trace, not a fixed list.
