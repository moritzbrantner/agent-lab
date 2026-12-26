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
/** "2.8 times", or "15 times" when a decimal would add nothing. */
export const times = (value: number, base: number) => {
  const ratio = value / base;
  return `${ratio < 10 ? precise.format(ratio) : count(ratio)} times`;
};
const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });
/** "2026-12-21" is "21 December 2026". */
export const day = (iso: string) => date.format(new Date(iso));

/** "qwen2.5-coder:7b Q4_K_M" is "Qwen2.5 Coder 7B, 4 bits per weight". */
export function modelName(id: string) {
  return id
    .split(" and ")
    .map((model) => {
      const [, size, bits] = /qwen2\.5-coder[:-]([\d.]+)b.* (?:Q|BF)(\d+)/i.exec(model) ?? [];
      return size ? `Qwen2.5 Coder ${size}B, ${bits} bits per weight` : model;
    })
    .join(" and ");
}

export const count = (value: number) => whole.format(value);
export const seconds = (value: number) => `${value < 100 ? precise.format(value) : count(value)} s`;
export const gibibytes = (value: number) =>
  value === 0 ? "0 GiB" : `${precise.format(value / 2 ** 30)} GiB`;
