import { test, expect, type Page } from "@playwright/test";

// Logging moves the cursor; the page has to move with it, because the sticky
// header and logging panel leave only a narrow band of the list visible.

const names: string[] = [];

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());
  await page.goto("/workout/start");
  await page.getByRole("button", { name: /Freeform session/ }).click();
  await expect.poll(() => page.evaluate(async () => {
    const { forgeDB } = await import("/db/forge-db.ts" as string);
    return forgeDB.exercises.count();
  })).toBeGreaterThan(2);
  names.splice(0, names.length, ...await page.evaluate(async () => {
    const { forgeDB } = await import("/db/forge-db.ts" as string);
    const session = (await forgeDB.sessions.toArray())[0];
    const exercises = (await forgeDB.exercises.toArray()).filter((e: any) => e.type === "strength").slice(0, 2);
    const items = exercises.map((e: any) => ({
      performedExerciseId: crypto.randomUUID(), sessionItemId: crypto.randomUUID(), exerciseId: e.id,
      setCount: 4, setTargets: Array.from({ length: 4 }, () => ({ id: crypto.randomUUID(), reps: 8 })),
    }));
    await forgeDB.sessions.update(session.id, { liveStructure: JSON.stringify({ blocks: [{ id: crypto.randomUUID(), type: "superset", items }] }) });
    return exercises.map((e: any) => e.name);
  }));
  await page.reload();
  await expect(page.getByRole("textbox").first()).toBeVisible();
});

const logSet = async (page: Page) => {
  await page.getByRole("textbox").nth(0).fill("20");
  await page.getByRole("textbox").nth(1).fill("8");
  await page.getByRole("button", { name: "LOG SET", exact: true }).click();
};

/** Title and active row both sit between the sticky header and the logging panel. */
const expectInView = async (page: Page, title: string, activeRow: RegExp) => {
  await expect(page.getByRole("button", { name: activeRow })).toHaveCount(1);
  await expect(async () => {
    const header = (await page.locator("header").boundingBox())!;
    const panel = (await page.locator("[data-set-panel]").boundingBox())!;
    const heading = (await page.getByRole("button", { name: title, exact: true }).boundingBox())!;
    const row = (await page.getByRole("button", { name: activeRow }).boundingBox())!;
    expect(heading.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
    expect(row.y + row.height).toBeLessThanOrEqual(panel.y + 1);
  }).toPass({ timeout: 5000 });
};

test("logging through a superset brings each next exercise into view", async ({ page }) => {
  await logSet(page);
  await expectInView(page, `A2. ${names[1]}`, /^Set 1 — active/);
  await logSet(page);
  await expectInView(page, `A1. ${names[0]}`, /^Set 2 — active/);
  await logSet(page);
  await expectInView(page, `A2. ${names[1]}`, /^Set 2 — active/);
});

test("adding a set brings the new row into view", async ({ page }) => {
  // Playwright's click would scroll the button into view first and hide the bug.
  await page.getByRole("button", { name: "ADD SET", exact: true }).nth(1).evaluate((el: HTMLElement) => el.click());
  await expectInView(page, `A2. ${names[1]}`, /^Set 5 — active/);
});

test("tapping a row that is already visible does not move the page", async ({ page }) => {
  await logSet(page);
  await expectInView(page, `A2. ${names[1]}`, /^Set 1 — active/);
  await page.waitForTimeout(700); // let the smooth scroll finish
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Set 2 — upcoming", exact: true }).last().click();
  await expect(page.getByRole("button", { name: /^Set 2 — active/ })).toBeVisible();
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
});
