import { test, expect } from "@playwright/test";

// Smoke net for the in-workout "Edit Structure" sheet (workout/edit-structure). Guards
// that the sheet opens over an active session and that a structural edit (add a set to a
// block) flows through to the live structure. Fresh context => empty IndexedDB => seed.

test("edit structure: opening the sheet and adding a set updates the block", async ({ page }) => {
  await page.goto("/workout/start");
  await page.getByRole("button", { name: /Freeform session/ }).click();
  await expect(page).toHaveURL(/\/workout\/active/);

  await page.getByRole("button", { name: "Add exercise" }).first().click();
  await page.getByRole("button", { name: "Bench Press Chest · Barbell", exact: true }).click();
  await page.getByRole("button", { name: "Add 1 exercise", exact: true }).click();

  // Open the edit-structure sheet from the overflow menu.
  await page.getByRole("button", { name: "More options" }).click();
  await page.getByRole("menuitem", { name: "Edit workout" }).click();

  const sheet = page.getByRole("dialog", { name: "Edit workout" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText("Bench Press")).toBeVisible();
  await expect(sheet.getByText("3 sets")).toBeVisible();

  // Add a set to the block via its options menu.
  await sheet.getByRole("button", { name: "Edit Bench Press" }).click();
  await sheet.getByRole("button", { name: "Add set" }).click();

  await expect(sheet.getByText("4 sets").first()).toBeVisible();
});

test("pick across searches, group, reorder, undo and keep logged sets after reload", async ({ page }) => {
  await page.goto("/workout/start");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByRole("button", { name: /Freeform session/ }).click();
  await page.getByRole("button", { name: "Add exercise" }).first().click();
  await button("Bench Press Chest · Barbell").click();
  await button("More sets for Bench Press").click();
  await page.getByRole("searchbox").fill("squat");
  await button("Filters").click();
  await button("Quads").click();
  await page.getByRole("button", { name: /Show \d+ exercise/ }).click();
  await button("Back Squat Quads · Barbell").click();
  await button("Remove Quads filter").click();
  await page.getByRole("searchbox").fill("row");
  await button("Barbell Row Back · Barbell").click();
  await button("Add 3 exercises").click();
  await expect(page.getByRole("heading", { name: "Set 1 of 10" })).toBeVisible();
  await page.getByRole("textbox").nth(0).fill("60");
  await page.getByRole("textbox").nth(1).fill("5");
  await button("LOG SET").click();
  await expect(page.getByText("60 kg × 5")).toBeVisible();

  async function edit() {
    await button("More options").click();
    await page.getByRole("menuitem", { name: "Edit workout" }).click();
  }
  await edit();
  await button("Edit Bench Press").click();
  await button("Create superset with…").click();
  await button("Barbell Row · 3 sets").click();
  await button("Create superset").click();
  await expect(button("Edit Barbell Row")).toContainText("4 sets");
  const handle = await button("Reorder B").boundingBox();
  const top = await button("Reorder A").boundingBox();
  await page.mouse.move(handle!.x + 15, handle!.y + 15);
  await page.mouse.down();
  await page.mouse.move(top!.x + 15, top!.y + 15, { steps: 12 });
  await page.mouse.up();
  await expect(button("Edit Bench Press")).toContainText("B1");
  // Let the drop overlay finish before the next pointer interaction.
  await expect(page.getByTestId("drag-preview")).toHaveCount(0);
  await button("Undo").click();
  await expect(button("Edit Bench Press")).toContainText("A1");
  await button("Reorder A").click();
  await button("↓ Move down").click();
  await expect(button("Edit Bench Press")).toContainText("B1");
  await button("Undo").click();
  await expect(button("Edit Bench Press")).toContainText("A1");
  await button("Save changes").click();
  await expect(button("Save changes")).toHaveCount(0);
  await page.reload();
  await edit();
  await expect(button("Edit Bench Press")).toContainText("1 logged");
  await button("Edit Barbell Row").click();
  await button("Move out of superset").click();
  await expect(button("Edit Barbell Row").getByText("B", { exact: true })).toBeVisible();
  await button("Save changes").click();
  await expect(page.getByText("60 kg × 5")).toBeVisible();
});
