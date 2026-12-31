import type { Locator, Page } from "@playwright/test";

import { expect, test } from "./lab";

const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const cells = async (row: Locator) => row.getByRole("cell").allInnerTexts();
/** The bars of a chart as label and value, each with a drawn length above zero or none. */
async function bars(chart: Locator) {
  const found: [string, string][] = [];
  for (const bar of await chart.getByRole("listitem").all()) {
    const [label, value] = (await bar.innerText()).split("\n").filter(Boolean);
    const box = await bar.locator("[aria-hidden]").boundingBox();
    expect((box?.width ?? 0) > 0, `${label}: ${value}`).toBe(!/^0( |$)/.test(value!));
    found.push([label!, value!]);
  }
  return found;
}

test("the kinds and results of the bugs can be combined and shared", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("combobox", { name: "Kind" }).selectOption("Error handling");
  await page.getByRole("combobox", { name: "Result" }).selectOption("Not fixed");
  await expect(page).toHaveURL(/\?kind=error-handling&result=failed$/);
  const rows = page.getByRole("table", { name: "Bugs" }).locator("tbody tr");
  await expect(rows).toHaveCount(6);
  await page.reload();
  await expect(rows).toHaveCount(6);
  await page.getByRole("combobox", { name: "Kind" }).selectOption("Performance");
  await page.getByRole("combobox", { name: "Result" }).selectOption("Fixed by the model");
  await expect(page.getByText("No bug of this kind has this result.")).toBeVisible();
  await page.getByRole("button", { name: "Show all bugs" }).click();
  await expect(rows).toHaveCount(35);
});

const early = [
  ["./", "combobox", "Kind", "Error handling", "?kind=error-handling"],
  ["experiments/", "combobox", "Idea", "Shorten the history", "?experiment=compact-context"],
  ["failures/", "button", "Small tasks", "", "?on=tasks"],
] as const;
for (const [address, role, name, option, query] of early) {
  test(`a choice made before the scripts arrive is kept: ${name}`, async ({ page }) => {
    // As on a slow connection, the page is only its HTML until its scripts are let through.
    let deliver = () => {};
    const late = new Promise<void>((resolve) => (deliver = resolve));
    await page.route(/\.js$/, async (route) => {
      await late;
      await route.continue();
    });
    await page.goto(address, { waitUntil: "commit" });
    const control = page.getByRole("main").getByRole(role, { name, exact: true });
    // The visitor chooses at once. The control may make them wait for the scripts, but not forget.
    const chosen = option ? control.selectOption(option) : control.click();
    await Promise.race([chosen, expect(control).toBeDisabled()]);
    deliver();
    await chosen;
    await expect(page).toHaveURL((url) => url.search === query);
    await (option
      ? expect(control).toHaveValue(query.split("=")[1]!)
      : expect(control).toHaveAttribute("aria-pressed", "true"));
  });
}

test("a bug leads to its source and says why the model failed", async ({ page }) => {
  await page.goto("./?task=hmac-copy-attributes");
  const dialog = page.getByRole("dialog", { name: "HMAC.copy() does not correctly copy" });
  const part = (name: string) => dialog.getByRole("region", { name, exact: true });
  await expect(part("Real fix, no model")).toContainText("Fixed");
  await expect(part("One attempt")).toContainText("The refusal ended the run.");
  await expect(part("With feedback")).toContainText("kept missing until its steps ran out");
  await expect(part("With feedback")).toContainText("The source was not changed");
  await expect(part("With feedback").getByRole("link", { name: "Files" })).toHaveAttribute(
    "href",
    /\/tree\/main\/evidence\/corpus\/local-v1\/runs\/[0-9a-f]{24}$/,
  );
  await expect(dialog.getByRole("link", { name: "Report" })).toHaveAttribute(
    "href",
    /^https:\/\/github\.com\/python\/cpython\/issues\/\d+$/,
  );
  await expect(dialog.getByRole("link", { name: "Real fix" })).toHaveAttribute(
    "href",
    /^https:\/\/github\.com\/python\/cpython\/commit\/[0-9a-f]{40}$/,
  );
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/agent-lab\/$/);
});

test("a changed bug says what its tests did and leads to the change", async ({ page }) => {
  await page.goto("./?task=mimetypes-invalid-utf8");
  const run = page.getByRole("dialog").getByRole("region", { name: "With feedback", exact: true });
  await expect(run).toContainText("0 of 3 tests for the bug pass, and 34 of the 35 other tests");
  await expect(run.getByRole("listitem")).toHaveCount(4);
  await expect(run.getByRole("link", { name: "What the model changed" })).toHaveAttribute(
    "href",
    /\/runs\/[0-9a-f]{24}\/patch\.diff$/,
  );
});

test("the pages lead to each other and have their own titles", async ({ page }) => {
  await page.goto("./");
  await expect(page).toHaveTitle("Repairs · Agent Lab");
  const nav = page.getByRole("navigation", { name: "Previous and next page" });
  for (const name of ["Failures", "Experiments", "Benchmarks"]) {
    await nav.getByRole("link", { name: `Next: ${name}` }).click();
    await expect(page).toHaveTitle(`${name} · Agent Lab`);
  }
  await expect(nav.getByRole("link")).toHaveText(["Previous: Experiments"]);
});

test("the charts of an experiment agree with its table", async ({ page }) => {
  for (const id of ["routing", "placement", "helper"]) {
    await page.goto(`experiments/?experiment=${id}`);
    const experiment = region(page, "Experiment");
    const table = experiment.getByRole("table");
    await expect(page.getByRole("combobox", { name: "Idea" })).toHaveValue(id);
    const rows = await Promise.all((await table.locator("tbody tr").all()).map(cells));
    const solved = await bars(experiment.getByRole("list", { name: "Tasks solved" }));
    expect(solved).toEqual(rows.map((row) => [row[0], row[3] === "5 of 5" ? "1" : "0"]));
    const time = await bars(experiment.getByRole("list", { name: "Time" }));
    expect(time).toEqual(rows.map((row) => [row[0], row[5]]));
  }
});

test("an idea that was rejected says so", async ({ page }) => {
  await page.goto("experiments/?experiment=fine-tuning");
  await expect(region(page, "Experiment")).toContainText("The lab rejected this change");
});

test("benchmark charts are drawn and agree with their tables", async ({ page }) => {
  await page.goto("benchmarks/");
  const models = region(page, "Models");
  const solved = await bars(models.getByRole("list", { name: "Tasks solved" }));
  const rows = await Promise.all((await models.locator("tbody tr").all()).map(cells));
  expect(solved.map(([, value]) => Number(value))).toEqual(
    solved.map((_, column) => rows.filter((row) => row[column + 1]!.startsWith("5 of 5")).length),
  );

  const loop = region(page, "Run length");
  await expect(loop.locator("polyline")).toHaveCount(4);
  for (const line of await loop.locator("polyline").all()) {
    await expect(line).not.toHaveCSS("stroke", "none");
  }
  await loop.getByRole("slider").press("End");
  const longest = loop.getByRole("row").filter({ has: page.getByText("32", { exact: true }) });
  await expect(longest).toHaveCount(4);
  for (const row of await longest.all()) {
    const [name, , , bytes] = await cells(row);
    await expect(loop.locator("figcaption")).toContainText(`${name} ${bytes}`);
  }
});

test("the page links to the other labs", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Labs" }).click();
  await expect(
    page.getByRole("dialog", { name: "Labs" }).getByRole("link", { name: /Cloth Lab/ }),
  ).toHaveAttribute("href", "https://moritzbrantner.github.io/cloth-lab/");
});
