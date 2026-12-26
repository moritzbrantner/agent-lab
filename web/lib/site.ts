/** The shape of data/site.json, which `python -m agent_lab.site` writes from the evidence. */

export type Machine = { cpu: string; gpu: string; ram_gib: number };

export type Cost = {
  wall_seconds: number;
  input_tokens: number;
  model_calls: number;
  tool_calls: number;
};
export type Outcome = Cost & {
  status: "pass" | "fail" | "error";
  signature: string | null;
  generated_tokens: number;
  /** Folder of this run in the repository. */
  run: string;
  /** Whether the source differs after the run. Only then the tests run again. */
  changed: boolean;
  /** Why the changed source could not be tested. */
  problem: string | null;
  /** The tool whose refusal ended the run. */
  refused_tool: string | null;
  failed_tests: string[];
  /** Tests that passed after the run. Null when they did not run. */
  fail_to_pass: number | null;
  pass_to_pass: number | null;
};
export type RepairTask = {
  id: string;
  title: string;
  category: string;
  difficulty: string;
  split: "development" | "held-out";
  capabilities: string[];
  changed_lines: number;
  files: string[];
  issue: string;
  fix_commit: string;
  fixed_on: string;
  tests: { fail_to_pass: number; pass_to_pass: number; visible_passing: number };
  /** The tests that show the bug: they fail before the fix. */
  failing_tests: string[];
  outcomes: Record<StrategyId, Outcome>;
};
export type StrategyId = "reference-patch" | "local-model" | "local-model-iterative";
type Score = { passed: number; samples: number };
export type Strategy = {
  id: StrategyId;
  development: Score;
  held_out: Score;
  totals: Cost & { output_tokens: number; inference_seconds: number; tool_seconds: number };
};
export type Repairs = {
  source: string;
  recorded: string;
  machine: Machine;
  model: string;
  model_vram_bytes: number;
  budget: {
    context_size: number;
    max_output_tokens: number;
    max_steps: number;
    max_tool_calls: number;
  };
  strategies: Strategy[];
  tasks: RepairTask[];
};

export type Signature = {
  id: string;
  class: string;
  description: string;
  check: string | null;
  handling: string;
  samples: number;
  by_strategy: Partial<Record<StrategyId, number>>;
  tasks: string[];
};
export type FailureReport = {
  source: string;
  failed: number;
  unclassified: number;
  classes: Record<string, string>;
  signatures: Signature[];
};
export type Failures = { repairs: FailureReport; tasks: FailureReport };

export type Verdict =
  | "candidate_dominates"
  | "baseline_dominates"
  | "tradeoff"
  | "equivalent"
  | "mixed"
  | "unavailable";
export type TaskResult = Cost & {
  task: string;
  passed: number;
  samples: number;
  errors: number;
  generated_tokens: number;
  peak_ram_bytes: number;
  peak_vram_bytes: number;
};
export type Variant = {
  id: string;
  model: string | null;
  tasks: TaskResult[];
  verdict: Record<"generated_tokens" | "wall_seconds" | "peak_ram_bytes", Verdict> | null;
};
export type Experiment = {
  id: string;
  source: string;
  recorded: string;
  machine: Machine;
  variants: Variant[];
  decision: {
    status: string;
    unknown_correctness: boolean;
    correctness_regressions: string[];
  } | null;
};

export type Models = {
  source: string;
  recorded: string;
  machine: Machine;
  profiles: { id: string; model: string; placement: string; tasks: TaskResult[] }[];
};
export type Target = {
  id: string;
  description: string;
  aggregation: string;
  field: string;
  operator: ">=" | "<=";
  limit: number;
  required: boolean;
  status: "pass" | "fail" | "unavailable";
  met: number;
  checked: number;
};
export type Release = {
  source: string;
  recorded: string;
  machine: Machine;
  status: string;
  samples: number;
  targets: Target[];
};

export type Site = {
  repairs: Repairs;
  failures: Failures;
  experiments: Experiment[];
  models: Models;
  release: Release;
};
