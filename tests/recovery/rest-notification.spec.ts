import { expect, test } from "@playwright/test";

test("rest notification follows the stored timer without requiring a push service", async ({ page, context, request }) => {
  const key = await request.get("/api/v1/rest-push");
  expect((await key.json()).publicKey).toHaveLength(87);
  await context.grantPermissions(["notifications"]);
  await page.route("**/api/v1/**", route => route.abort());
  await page.goto("/settings");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  const toggle = page.getByRole("switch", { name: "Workout notification" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await page.goto("/workout/start");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByRole("button", { name: /Freeform session/ }).click();
  await button("Add exercise").first().click();
  await button("Bench Press Chest · Barbell").click();
  await button("Add 1 exercise").click();
  const notifications = () => page.evaluate(async () =>
    (await (await navigator.serviceWorker.ready).getNotifications({ tag: "forge-rest" }))
      .map(n => ({ title: n.title, end: n.data.end, body: n.body })));
  await expect.poll(notifications).toMatchObject([{
    title: "Workout in progress", body: expect.stringContaining("Bench Press · Set 1 of 3"),
  }]);
  await page.getByRole("textbox").nth(0).fill("60");
  await page.getByRole("textbox").nth(1).fill("5");
  await button("LOG SET").click();
  await expect.poll(notifications).toMatchObject([{ title: expect.stringContaining("Rest until") }]);
  await button("Pause rest timer").click();
  await expect.poll(notifications).toMatchObject([{ title: "Rest paused" }]);
  await button("Resume rest timer").click();
  await expect.poll(notifications).toMatchObject([{ end: expect.any(Number) }]);
  const worker = context.serviceWorkers()[0]!;
  const action = (name: string) => worker.evaluate(async action => {
    const sw = self as unknown as ServiceWorkerGlobalScope;
    const [notification] = await sw.registration.getNotifications({ tag: "forge-rest" });
    sw.dispatchEvent(new NotificationEvent("notificationclick", { notification: notification!, action }));
  }, name);
  const end = (await notifications())[0]!.end;
  await action("extend");
  await expect.poll(notifications).toMatchObject([{ end: end + 30000 }]);
  await action("skip");
  await expect.poll(notifications).toMatchObject([{
    title: "Workout in progress", body: expect.stringContaining("Bench Press · Set 2 of 3\n60 kg × 5 reps"),
  }]);
  await expect(button("Pause rest timer")).toHaveCount(0);

  // Deliver a synthetic push after the page closes, using the worker's clock
  // to avoid waiting through an entire rest.
  await page.getByRole("textbox").nth(0).fill("60");
  await page.getByRole("textbox").nth(1).fill("5");
  await button("LOG SET").click();
  await expect.poll(notifications).toMatchObject([{ end: expect.any(Number) }]);
  const expiry = (await notifications())[0]!.end;
  await page.close();
  await worker.evaluate(deadline => {
    Date.now = () => deadline + 100;
    self.dispatchEvent(new PushEvent("push", { data: JSON.stringify({ deadline }) }));
  }, expiry);
  await expect.poll(() => worker.evaluate(async () => {
    const sw = self as unknown as ServiceWorkerGlobalScope;
    return (await sw.registration.getNotifications({ tag: "forge-rest" })).map(n => n.title);
  })).toEqual(["Rest complete"]);
  const resumed = await context.newPage();
  await resumed.route("**/api/v1/**", route => route.abort());
  await resumed.goto("/workout/active");
  const titles = () => resumed.evaluate(async () =>
    (await (await navigator.serviceWorker.ready).getNotifications({ tag: "forge-rest" })).map(n => n.title));
  await expect.poll(titles).toEqual(["Workout in progress"]);
  await resumed.getByRole("button", { name: "More options" }).click();
  await resumed.getByRole("menuitem", { name: "Finish Workout" }).click();
  await resumed.getByRole("button", { name: "Finish", exact: true }).click();
  await expect.poll(titles).toEqual([]);
});
