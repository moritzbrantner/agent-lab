# Runtime

`run(adapter, tools, config, state, emit)` owns one explicit `AgentState`.
Messages, steps, model attempts, retries and tool counts remain available after
failure. No hidden global state or backend-specific routing exists in the loop.

`SequenceAdapter` and `FunctionAdapter` run the same deterministic tool fixture.
`OllamaAdapter` consumes the local [chat API](https://docs.ollama.com/api/chat)
with schema-constrained replies (`content`, `calls`). Prompts declare available
tool names/arguments. Capture the digest from `/api/tags` in `AgentConfig`.
Only loopback endpoints are supported. Sampling/context/output bounds are explicit.

Only explicitly transient pre-completion model errors retry with bounded backoff.
Tool failures and uncertain transport failures propagate. Cancelling a run marks
state cancelled and propagates cancellation; a finite blocking HTTP request may
finish in its worker thread but its result is discarded. Trusted synchronous
tools must be finite computations. Async external tools receive a timeout and
cancellation. These callables do not constitute filesystem/process isolation.

## Strategies

`feedback=None` is the one-shot reference strategy described above.
`run(..., feedback=Feedback())` is the iterative strategy: verdicts of checks the
runtime already makes are returned to the model as a user message (marked
`feedback`, traced as a `feedback` event) and the run continues:

- a malformed reply, noting when it was cut off at `max_output_tokens`;
- a call to an unregistered tool, which does not run, with the registered names;
- a tool that rejects its arguments (`ValueError`, `KeyError`, `TypeError`,
  raised before any effect), returned as an `error` tool result;
- a completion rejected by `Feedback.completion(state, tools)`; the default
  rejects finishing without any tool call when tools are registered.

Step, retry and tool budgets are unchanged, so every feedback turn spends a step
and its model work is counted. Permission denials, unknown transport outcomes
and budget exhaustion stay terminal. The first `state` event records the
registered tool names and strategy so feedback replays identically.
