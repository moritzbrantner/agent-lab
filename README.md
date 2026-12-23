# agent-lab

Local agent experiments that compare independently verified capability and compute.
The results are on [the site](https://moritzbrantner.github.io/agent-lab/).

Implementation follows the [research roadmap](https://github.com/moritzbrantner/agent-lab/issues/1).

Requires Python 3.15 and uv 0.11.21. Install declared dependencies with
`uv sync --locked`. Run `make check` for the canonical deterministic gate and
`make format` for explicit formatting. No inference server is needed for tests.

`uv run --locked python -m agent_lab validate result.json`
validates the [result contract](schemas/result-v1.json). Commands `compare` and
`summarize` produce JSON; see the [experiment protocol](docs/experiment-protocol.md).

Start a [local workspace](docs/workspace.md) with
`uv run --locked python -m agent_lab.workspace --help`. Sessions retain project
context, attachments, permission decisions, tool activity, and recoverable runs.

[Fixed-hardware release thresholds](docs/releases.md) report pass, fail, or
unavailable on explicit workloads. The research roadmap is implemented; release
readiness depends on measured correctness and resources, with negative results
retained alongside successful experiments. The [failure taxonomy](docs/failures.md)
classifies every failed release sample from its retained traces. The
[historical repair corpus](docs/corpus.md) contains 35 real CPython bug fixes,
split into development and held-out tasks and graded by the fix commits' own
tests.

## Site

`web/` is a static Next.js site. `agent_lab.site` exports what it shows from the
committed evidence, so Python decides every verdict and the site only words and
draws it. Nothing from traces, permissions or prompts is exported. With
[Bun](https://bun.sh), run in `web/`:

```sh
bun install
bun run data          # export the evidence to web/data/site.json
bun run dev
bun run check         # export, format, lint, types, unit tests and build
bunx playwright test  # visitor journeys against the build
```

`uv run --locked python -m agent_lab.performance check` counts the requests of the
agent loop with a scripted model and compares them with `.performance/results.json`.
After an intended change, `update` rewrites that file.
