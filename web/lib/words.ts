import type { StrategyId } from "./site";

export const strategies: Record<StrategyId, { label: string; color: string }> = {
  "local-model": { label: "One attempt", color: "var(--charts-series-1)" },
  "local-model-iterative": { label: "With feedback", color: "var(--charts-series-2)" },
  "reference-patch": { label: "Real fix, no model", color: "var(--charts-series-3)" },
};

const tasks: Record<string, string> = {
  "batch-sum": "Add up batches",
  "index-changes": "Index changes",
  "repair-add": "Fix an add function",
  "retrieve-fact": "Look up a fact",
  "sort-records": "Sort records",
  sum: "Add numbers",
  "repository-unknown-usage": "Repair agent-lab",
};

export function taskName(id: string) {
  const held = id.startsWith("held-");
  const name = tasks[held ? id.slice(5) : id] ?? plain(id);
  return held ? `${name} (held out)` : name;
}

const special: Record<string, string> = {
  "api-contract": "API contract",
  "performance-correctness": "Performance",
};

/** An identifier as words: "rejected-tool-arguments" is "Rejected tool arguments". */
export function plain(id: string) {
  if (special[id]) return special[id];
  const words = id.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const whole = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const precise = new Intl.NumberFormat("en", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
export const count = (value: number) => whole.format(value);
export const seconds = (value: number) => `${value < 100 ? precise.format(value) : count(value)} s`;
export const gibibytes = (value: number) =>
  value === 0 ? "0 GiB" : `${precise.format(value / 2 ** 30)} GiB`;
