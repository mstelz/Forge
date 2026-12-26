import { formatWeight } from "./lib/units";
import { getLastLogValuesForExercise } from "./lib/session/prior-values";
import { SETTINGS_ID } from "../shared/settings";
import { forgeDB } from "./db/forge-db";
import { getActiveSession, listSessionLogs } from "./db/queries";
import { updateRestTimer } from "./db/mutations";
import { deriveCursor, parseLiveStructure, parseRestTimer } from "./pages/workout/logger/structure";
import { changeTimer, deadline } from "./lib/rest-lock";
import type { RestAlertMode } from "./lib/rest-alert";
import type { Session } from "../shared";

declare const self: ServiceWorkerGlobalScope;
const tag = "forge-rest";
const reg = self.registration;
const pref = "restPushMode";

async function nextSet(session: Session, details = false) {
  const plan = parseLiveStructure(session.liveStructure);
  const cursor = deriveCursor(plan, await listSessionLogs(session.id));
  if (!cursor) return plan.blocks.length ? "All planned sets complete" : "Add an exercise to get started";
  const item = plan.blocks[cursor.blockIdx]?.items[cursor.itemIdx];
  if (!item) return "Return to workout";
  const exercise = await forgeDB.exercises.get(item.exerciseId);
  const label = (exercise?.name ?? "Next exercise") + " · Set " + (cursor.slotIdx + 1) + " of " + item.setCount;
  if (!details) return label;
  const last = await getLastLogValuesForExercise(item.exerciseId);
  const unit = (await forgeDB.settings.get(SETTINGS_ID))?.weightUnit ?? "kg";
  const slot = item.setTargets[cursor.slotIdx];
  const reps = last?.reps ?? slot?.reps ?? slot?.repsMin ?? item.uniformReps;
  const weight = last?.weightKg != null ? formatWeight(last.weightKg, unit) : "";
  const values = [weight, reps != null ? reps + " reps" : ""].filter(Boolean).join(" × ");
  return [label, values].filter(Boolean).join("\n");
}

async function schedule(end: number | null) {
  const subscription = await reg.pushManager?.getSubscription();
  if (!subscription) return;
  const result = await fetch("/api/v1/rest-push", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription, deadline: end, delay: end ? Math.max(0, end - Date.now()) : 0 }),
    signal: AbortSignal.timeout(5000),
  });
  if (!result.ok) throw new Error("Rest push unavailable");
}

async function refresh(mode: RestAlertMode | null, foreground = false, mustShow = false) {
  if (mode) await forgeDB.meta.put({ key: pref, value: mode, updatedAt: Date.now() });
  else await forgeDB.meta.delete(pref);
  const session = await getActiveSession();
  const timer = parseRestTimer(session?.restTimer);
  const end = deadline(timer);
  const current = await reg.getNotifications({ tag });
  if (!mode || !session) {
    for (const n of current) n.close();
    await schedule(null).catch(() => {});
    if (!mode) await (await reg.pushManager?.getSubscription())?.unsubscribe();
    return;
  }
  if (!end || end <= Date.now()) {
    const previous = current[0]?.data;
    // Keep the audible completion visible until the user returns to Forge.
    if (!foreground && previous?.done && previous.id === session.id && timer.status === "idle") {
      if (mustShow) await reg.showNotification(current[0]!.title, {
        tag, icon: "/icon-192.png", silent: true, requireInteraction: true,
        body: current[0]!.body, data: previous,
      });
      return;
    }
    const paused = timer.status === "paused";
    const minutes = Math.max(0, Math.floor((Date.now() - session.startedAt) / 60000));
    const elapsed = minutes ? minutes + " min elapsed" : "Just started";
    const details = await nextSet(session, true).catch(() => "Return to workout");
    const options = {
      tag, icon: "/icon-192.png", silent: true, requireInteraction: true,
      body: details + (details.includes("\n") ? " · " : "\n") + elapsed,
      timestamp: session.startedAt, data: { id: session.id, workout: true },
      actions: [{ action: "open", title: "Open workout" }],
    };
    await Promise.all([
      reg.showNotification(paused ? "Rest paused" : "Workout in progress", options),
      previous?.workout ? Promise.resolve() : schedule(null).catch(() => {}),
    ]);
    return;
  }
  const finish = new Date(end).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
  const options = {
    tag, icon: "/icon-192.png", silent: true, requireInteraction: true,
    body: await nextSet(session).catch(() => "Return to workout"), data: { id: session.id, end },
    actions: [{ action: "extend", title: "+30s" }, { action: "skip", title: "Skip rest" }],
  };
  await Promise.all([
    reg.showNotification("Rest until " + finish, options),
    schedule(end).catch(() => {}),
  ]);
}

/** Resolves to true once it has shown the updated notification. */
async function act(id: string | undefined, end: number, action: string): Promise<boolean> {
  const mode = (await forgeDB.meta.get(pref))?.value as RestAlertMode | undefined;
  const session = await getActiveSession();
  if (!mode || !session || (id && session.id !== id)) return false;
  const updated = changeTimer(parseRestTimer(session.restTimer), end, action, Date.now());
  if (!updated || !await updateRestTimer(session, JSON.stringify(updated))) return false;
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of windows) client.postMessage({ type: "forge-flush" });
  if (action !== "expire") {
    await refresh(mode);
    return true;
  }
  const options = {
    tag, icon: "/icon-192.png", requireInteraction: true, data: { id: session.id, done: true }, body: await nextSet(session, true).catch(() => "Return to workout"),
    silent: mode === "silent", renotify: true,
    ...(mode === "both" || mode === "vibration" ? { vibrate: [200, 100, 200] } : {}),
  };
  await reg.showNotification("Rest complete", options);
  return true;
}

// Serialize updates so a slow schedule cannot overtake a later pause or skip.
let queue = Promise.resolve();
function enqueue(event: ExtendableEvent, task: () => Promise<unknown>) {
  queue = queue.then(async () => { await task(); }).catch(() => console.warn("Rest notification unavailable"));
  event.waitUntil(queue);
}
self.addEventListener("message", event => {
  if (event.data?.type === "rest-refresh") enqueue(event, () => refresh(event.data.mode, event.data.foreground));
  if (event.data?.type === "rest-expire") enqueue(event, () => act(event.data.id, event.data.end, "expire"));
});
self.addEventListener("push", event => {
  const end = event.data?.json()?.deadline;
  if (typeof end === "number") enqueue(event, async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const visible = windows.some(w => w.visibilityState === "visible" && new URL(w.url).pathname === "/workout/active");
    // The open workout page sounds its own alert.
    if (!visible && await act(undefined, end, "expire")) return;
    // iOS revokes push access after a few pushes that show nothing, so always show something.
    const mode = (await forgeDB.meta.get(pref))?.value as RestAlertMode | undefined;
    if (mode && await getActiveSession()) return refresh(mode, visible, true);
    await reg.showNotification("Workout ended", { tag, icon: "/icon-192.png", silent: true });
    for (const n of await reg.getNotifications({ tag })) n.close();
  });
});
self.addEventListener("notificationclick", event => {
  if (event.notification.tag !== tag) return;
  event.notification.close();
  const { id, end } = event.notification.data;
  if (event.action && event.action !== "open") return enqueue(event, () => act(id, end, event.action));
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const active = windows.find(w => new URL(w.url).pathname === "/workout/active");
    if (active) await active.focus();
    else await self.clients.openWindow("/workout/active");
    const mode = (await forgeDB.meta.get(pref))?.value as RestAlertMode | undefined;
    if (mode) await refresh(mode, true);
  })());
});
