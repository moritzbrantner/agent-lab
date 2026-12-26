import type { Page } from "@playwright/test";
import { transition } from "xstate";

import { type Event, type State, addresses, machine, screenOf } from "../journeys/model";
import { name, planJourneys, start } from "../journeys/plan";
import { expect, test } from "./lab";

const { journeys } = planJourneys();

async function act(page: Page, event: Event) {
  const main = page.getByRole("main");
  switch (event.type) {
    case "OPEN": {
      const menu = page.getByRole("button", { name: "Menu" });
      if (await menu.isVisible()) await menu.click();
      return page.getByRole("link", { name: event.name, exact: true }).first().click();
    }
    case "PRESS":
      return main.getByRole("button", { name: event.name, exact: true }).click();
    case "CLICK":
      // One bug can be the example of several failures.
      return main.getByRole("link", { name: event.name }).first().click();
    case "SELECT":
      return main.getByRole("combobox", { name: event.field }).selectOption(event.name);
    case "CLOSE":
      return page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    case "BACK":
      return page.goBack();
    case "FORWARD":
      return page.goForward();
    case "RELOAD":
      return page.reload();
  }
}

async function expectState(page: Page, state: State) {
  const address = screenOf(state);
  const shown = addresses[address]!;
  await expect(page).toHaveURL((url) => url.pathname + url.search === `/agent-lab${address}`);
  // Behind an open dialog the page is hidden from readers, but still there.
  await expect(page.locator("h1")).toHaveText(shown.heading);
  await expect(page.getByRole("dialog")).toHaveCount(shown.dialog ? 1 : 0);
  if (shown.dialog) await expect(page.getByRole("dialog")).toHaveAccessibleName(shown.dialog);
  if (shown.pressed) {
    await expect(page.getByRole("main").locator('[aria-pressed="true"]')).toHaveText(shown.pressed);
  }
  for (const [region, text] of shown.texts) {
    const place = region
      ? page.getByRole("region", { name: region, exact: true })
      : page.getByRole("dialog");
    await expect(place).toContainText(text);
  }
  if (shown.rows) {
    const [table, count] = shown.rows;
    await expect(
      page.getByRole("table", { name: table, exact: true }).locator("tbody tr"),
    ).toHaveCount(count);
  }
}

test.describe.configure({ mode: "parallel" });

for (const [index, journey] of journeys.entries()) {
  test(`journey ${index + 1} of ${journeys.length}`, async ({ page }) => {
    await page.goto("./");
    let state: State = start;
    await expectState(page, state);
    for (const event of journey) {
      await test.step(name(event), async () => {
        await act(page, event);
        state = transition(machine, state, event)[0];
        await expectState(page, state);
      });
    }
  });
}

test("a broken link shows the default instead of failing", async ({ page }) => {
  await page.goto("./?cost=nope&kind=nope&result=nope&task=nope");
  await expect(page.getByRole("table", { name: "Bugs" }).locator("tbody tr")).toHaveCount(35);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto("failures/?on=nope");
  await expect(page.locator('main [aria-pressed="true"]')).toHaveText("Real bugs");
  await page.goto("experiments/?experiment=nope&measure=nope");
  await expect(page.getByRole("combobox", { name: "Idea" })).toHaveValue("relevant-context");
});
