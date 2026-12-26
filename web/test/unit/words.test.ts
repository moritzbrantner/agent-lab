import { expect, test } from "bun:test";

import { site } from "../../lib/data";
import { ideas, variants, verdicts } from "../../lib/experiments";
import { failureWords } from "../../lib/failures";
import { modelName, taskName } from "../../lib/words";

test("every failure and model in the evidence has words", () => {
  const found = Object.values(site.failures).flatMap(({ signatures }) => signatures);
  expect([...new Set(found.map(({ id }) => id))].sort()).toEqual(Object.keys(failureWords).sort());
  const models = site.experiments.flatMap(({ variants: setups }) => setups);
  for (const { model } of models) if (model) expect(modelName(model)).not.toContain(model);
});

test("every experiment, setup and verdict in the evidence has words", () => {
  expect(site.experiments.map(({ id }) => id).sort()).toEqual(Object.keys(ideas).sort());
  const used = new Set<string>();
  for (const { variants: setups } of site.experiments) {
    for (const { id, verdict, tasks } of setups) {
      used.add(id);
      for (const value of Object.values(verdict ?? {})) expect(verdicts[value]).toBeString();
      for (const { task } of tasks) expect(taskName(task)).not.toBe(task);
    }
  }
  expect([...used].sort()).toEqual(Object.keys(variants).sort());
});
