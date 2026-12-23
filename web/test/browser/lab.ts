import { type BrowserContext, expect, test as base } from "@playwright/test";

/** Collects every error a page reports, and checks at the end that nothing sticks out sideways. */
export function watch(context: BrowserContext) {
  const problems: string[] = [];
  context.on("weberror", (error) => problems.push(error.error().message));
  context.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  return async () => {
    expect(problems).toEqual([]);
    for (const page of context.pages()) {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, page.url()).toBeLessThanOrEqual(0);
    }
  };
}

export const test = base.extend<{ watched: void }>({
  watched: [
    async ({ context }, use) => {
      const check = watch(context);
      await use();
      await check();
    },
    { auto: true },
  ],
});

export { expect };
