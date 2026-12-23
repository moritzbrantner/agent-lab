import { expect, test } from "bun:test";

import { site } from "../../lib/data";
import { ideas, variants, verdicts } from "../../lib/experiments";
import { taskName } from "../../lib/words";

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
