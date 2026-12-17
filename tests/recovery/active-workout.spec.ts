import { chromium, expect, test, type Page } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function expectWorkout(page: Page) {
  await expect(page.getByText("60 kg × 5", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Barbell Row" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Back Squat" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Set 2 of 6" })).toBeVisible();
}

test("saved workout survives a freeze, offline restart and reconnection", async ({
  baseURL, viewport, launchOptions, request,
}, testInfo) => {
  const profile = await mkdtemp(join(tmpdir(), `forge-recovery-${testInfo.testId}-`));
  const launch = (offline: boolean) => chromium.launchPersistentContext(profile, {
    ...launchOptions, baseURL, viewport, offline,
  });
  const sessions = async () => (await (await request.get("/api/v1/sessions")).json()).sessions;
  const logs = async () => (await (await request.get("/api/v1/sessions/logs")).json()).logs;
  const first = await launch(false);
  try {
    const page = await first.newPage();
    await page.goto("/workout/start");
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.getByRole("button", { name: /Freeform session/ }).click();
    await expect(page).toHaveURL(/workout\/active/);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Add exercise").first().click();
    await button("Bench Press Chest · Barbell").click();
    await button("Back Squat Quads · Barbell").click();
    await button("Add 2 exercises").click();
    await expect.poll(async () => (await sessions())[0]?.liveStructure).toContain("performedExerciseId");
    const original = (await sessions())[0];
    const squatId = JSON.parse(original.liveStructure).blocks[1].items[0].exerciseId;

    await first.setOffline(true);
    await page.getByRole("textbox").nth(0).fill("60");
    await page.getByRole("textbox").nth(1).fill("5");
    await button("LOG SET").click();
    // Check the durable write separately from the UI refreshing offline.
    await expect.poll(() => page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open("forge");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        return await new Promise<number>((resolve, reject) => {
          const count = db.transaction("sessionSetLogs").objectStore("sessionSetLogs").count();
          count.onsuccess = () => resolve(count.result);
          count.onerror = () => reject(count.error);
        });
      } finally {
        db.close();
      }
    })).toBe(1);
    await expect(button("Pause rest timer")).toBeVisible();
    await button("More options").click();
    await page.getByRole("menuitem", { name: "Edit workout" }).click();
    await button("Edit Back Squat").click();
    await button("Remove from workout").click();
    await button("Save changes").click();
    await button("Add exercise").click();
    await button("Barbell Row Back · Barbell").click();
    await button("Add 1 exercise").click();
    await expectWorkout(page);
    expect(await logs()).toHaveLength(0);

    // Model a lock by hiding the document and suspending JavaScript across
    // a timer tick. Headless Chromium normally keeps all tabs visible.
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const cdp = await first.newCDPSession(page);
    await cdp.send("Debugger.enable");
    const paused = new Promise<void>(resolve => cdp.once("Debugger.paused", () => resolve()));
    const suspension = page.evaluate(() => { debugger; });
    await paused;
    await new Promise(resolve => setTimeout(resolve, 1200));
    await cdp.send("Debugger.resume");
    await suspension;
    await cdp.send("Debugger.disable");
    await page.evaluate(() => {
      Reflect.deleteProperty(document, "visibilityState");
      Reflect.deleteProperty(document, "hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expectWorkout(page);
    await expect(button("Pause rest timer")).toBeVisible();
    const crashed = page.waitForEvent("crash");
    void cdp.send("Page.crash").catch(() => {});
    await crashed;
    await first.close();

    const second = await launch(true);
    try {
      const resumed = await second.newPage();
      await resumed.goto("/workout/start");
      expect(await resumed.evaluate(() => navigator.onLine)).toBe(false);
      await resumed.getByRole("button", { name: "Resume", exact: true }).click();
      await expectWorkout(resumed);
      await expect(resumed.getByRole("button", { name: "Pause rest timer" })).toBeVisible();

      await second.setOffline(false);
      await expect.poll(async () => {
        const structure = (await sessions())[0]?.liveStructure;
        return structure && !structure.includes(squatId) && JSON.parse(structure).blocks.length === 2;
      }, { timeout: 15_000 }).toBe(true);
      await expect.poll(logs).toHaveLength(1);
      expect(await logs()).toMatchObject([{ sessionId: original.id, weightKg: 60, reps: 5 }]);
      const synced = await sessions();
      expect(synced).toHaveLength(1);
      expect(JSON.parse(synced[0].liveStructure).blocks).toHaveLength(2);
      await resumed.reload();
      await expectWorkout(resumed);
    } finally {
      await second.close();
    }
  } finally {
    await first.close();
    await rm(profile, { recursive: true, force: true });
  }
});
