import type { TaskResult, Variant, Verdict } from "./site";
import { count, gibibytes, seconds } from "./words";

/** What was tried. What came out is always read from the evidence. */
export const ideas: Record<string, { title: string; tried: string }> = {
  "relevant-context": {
    title: "Show only the needed fact",
    tried: "Every fact except the requested one is left out before the model reads the task.",
  },
  "compact-context": {
    title: "Shorten the history",
    tried:
      "Each request carries a compact record of finished tool calls instead of the whole conversation.",
  },
  helper: {
    title: "Use a tool instead of the model",
    tried: "A tested program from the repository does the work without any model call.",
  },
  distillation: {
    title: "Turn solved runs into a tool",
    tried: "Verified successful runs select a reviewed program, which then does the work alone.",
  },
  "runtime-feedback": {
    title: "Send failed checks back",
    tried:
      "The model hears about every failed check, and may only finish after a passing one. The real fix is replayed without a model for comparison.",
  },
  routing: {
    title: "Try the small model first",
    tried:
      "A small model starts and hands over when its reply breaks a rule. In the last variant the large model does all tool work.",
  },
  retries: {
    title: "Pick from several candidates",
    tried:
      "Two tries of a small model and one of the large model, all verified before one is used.",
  },
  placement: {
    title: "Save memory",
    tried: "The same task with half the context, a smaller model, no GPU and finer weights.",
  },
  "self-improvement": {
    title: "Let the model tune its own setup",
    tried:
      "The model read its scores and proposed one change, to show only relevant facts. Held-out tasks protect against a setup that only fits the known ones.",
  },
  "fine-tuning": {
    title: "Train a small model",
    tried: "A small model was trained on 32 checked examples of adding batches.",
  },
};

export const variants: Record<string, string> = {
  full: "Everything",
  relevance: "Only the needed fact",
  retained: "Compact record",
  model: "Model",
  utility: "Tool",
  "local-model": "One attempt",
  "local-model-iterative": "With feedback",
  "reference-patch": "Real fix, no model",
  "single-strong": "Large model",
  "single-cheap": "Small model",
  "cheap-first": "Small model first",
  "role-specialized": "Split by role",
  single: "Large model once",
  regenerate: "Three candidates",
  "medium-q4-gpu": "Large model",
  "medium-context-2048": "Half the context",
  "small-q4-gpu": "Small model",
  "small-q4-cpu": "Small model on the CPU",
  "small-q8-gpu": "Small model, finer weights",
  untuned: "Before training",
  lora: "After training",
};

export type Measure = "wall_seconds" | "generated_tokens" | "peak_ram_bytes";
export const measures: { id: Measure; label: string; format(value: number): string }[] = [
  { id: "wall_seconds", label: "Time", format: seconds },
  { id: "generated_tokens", label: "Generated tokens", format: count },
  { id: "peak_ram_bytes", label: "Memory", format: gibibytes },
];

/** The words for what `agent_lab.experiments.compare` decided. */
export const verdicts: Record<Verdict, string> = {
  candidate_dominates: "Better",
  baseline_dominates: "Worse",
  tradeoff: "Trade-off",
  equivalent: "Same",
  /** The runs or tasks disagree. */
  mixed: "Varies",
  unavailable: "Not comparable",
};

export const solved = ({ tasks }: Variant) =>
  tasks.reduce((total, task) => total + (solves(task) ? 1 : 0), 0);
export const solves = (task: TaskResult) => task.passed === task.samples;
/** Runs that ended in an error have no result to judge. */
const errors = ({ tasks }: Variant) => tasks.reduce((sum, task) => sum + task.errors, 0);

const runs = ({ tasks }: Variant) => tasks.reduce((sum, task) => sum + task.samples, 0);

/** What a setup did next to the first one, in a sentence that starts after its name. */
export function outcome(reference: Variant, variant: Variant) {
  const [before, after, all] = [solved(reference), solved(variant), variant.tasks.length];
  const other = variants[reference.id]!;
  const broken = errors(variant);
  const result =
    all > 1
      ? `solves ${after} of ${all} tasks, "${other}" solves ${before}`
      : after > before
        ? `solves the task, "${other}" does not`
        : after < before
          ? `does not solve the task, "${other}" does`
          : after
            ? `solves the task, as "${other}" does`
            : `does not solve the task, nor does "${other}"`;
  return (
    `${result}. It takes ${seconds(total(variant, "wall_seconds"))} instead of ` +
    `${seconds(total(reference, "wall_seconds"))}.` +
    (broken ? ` ${broken} of its ${runs(variant)} runs ended in an error.` : "")
  );
}

/** The sum over the tasks of one average run. */
export const total = ({ tasks }: Variant, measure: Measure) =>
  measure === "peak_ram_bytes"
    ? Math.max(...tasks.map((task) => task[measure]))
    : tasks.reduce((sum, task) => sum + task[measure], 0);
