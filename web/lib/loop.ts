import results from "../../.performance/results.json";

export type LoopRow = {
  policy: string;
  steps: number;
  model_calls: number;
  request_bytes: number;
  last_request_bytes: number;
};
/** Exact counts. CI repeats them and requires the same values. */
export const loops = results as { id: string; results: LoopRow[] }[];

export const loopName = (workload: string, policy: string) =>
  `${workload === "read" ? "Reading" : "Searching"}, ${policy === "full" ? "whole history" : "compact record"}`;
