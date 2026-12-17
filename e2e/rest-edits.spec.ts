import { test, expect } from "@playwright/test";

test("additions and removals during rest survive timer expiry and reload", async ({ page }) => {
  await page.clock.install();
  await page.goto("/workout/start");
  await page.getByRole("button", { name: /Freeform session/ }).click();
  await expect(page).toHaveURL(/\/workout\/active/);
  const add = async (name: string) => {
    await page.getByRole("button", { name: "Add exercise" }).first().click();
    await page.getByRole("button", { name, exact: true }).click();
    await page.getByRole("button", { name: "Add 1 exercise", exact: true }).click();
  };
  await add("Bench Press Chest · Barbell");
  await add("Back Squat Quads · Barbell");
  await page.getByRole("textbox").nth(0).fill("60");
  await page.getByRole("textbox").nth(1).fill("5");
  await page.getByRole("button", { name: "LOG SET" }).click();
  const timer = page.getByRole("button", { name: "Pause rest timer" });
  await expect(timer).toBeVisible();
  await page.getByRole("button", { name: "More options" }).click();
  await page.getByRole("menuitem", { name: "Edit workout" }).click();
  const sheet = page.getByRole("dialog", { name: "Edit workout" });
  await sheet.getByRole("button", { name: "Edit Back Squat" }).last().click();
  await sheet.getByRole("button", { name: "Remove from workout" }).click();
  await sheet.getByRole("button", { name: "Save changes" }).click();
  const squat = page.getByText("Back Squat", { exact: true });
  await expect(squat).toHaveCount(0);
  await add("Barbell Row Back · Barbell");
  const row = page.getByText("Barbell Row", { exact: true }).first();
  await expect(row).toBeVisible();
  await page.clock.fastForward("05:00");
  await expect(timer).toBeHidden();
  await expect.soft(squat).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Bench Press", { exact: true }).first()).toBeVisible();
  await expect(row).toBeVisible();
  await expect(squat).toHaveCount(0);
});
