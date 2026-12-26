import { parseRestTimer } from "../pages/workout/logger/structure";
import { liveQuery } from "dexie";
import { getActiveSession, listSessionLogs } from "../db/queries";
import { getRestAlertMode } from "./rest-alert";
import { syncLog } from "../sync/sync-logger";

const preference = "forge:lock-screen-rest";
export function lockScreenEnabled() {
  try { return localStorage.getItem(preference) === "on"; }
  catch { return false; }
}
let listening = false;

/** Safe to repeat: the browser returns the current subscription if it is still valid. */
async function subscribeToPush(): Promise<boolean> {
  try {
    const reg = await navigator.serviceWorker.ready;
    const response = await fetch("/api/v1/rest-push", { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return false;
    const { publicKey } = await response.json();
    const options = { userVisibleOnly: true, applicationServerKey: publicKey };
    try {
      await reg.pushManager.subscribe(options);
    } catch (error) {
      // The server's key changed, for example after its database was replaced.
      if (!(error instanceof DOMException) || error.name !== "InvalidStateError") throw error;
      await (await reg.pushManager.getSubscription())?.unsubscribe();
      await reg.pushManager.subscribe(options);
    }
    return true;
  } catch (error) {
    syncLog({ level: "warn", category: "sw", message: "rest push subscription failed", detail: String(error) });
    return false;
  }
}

// Browsers can drop a subscription at any time, so renew it whenever Forge opens or reconnects.
async function renewPush() {
  if (!lockScreenEnabled() || Notification.permission !== "granted") return;
  if (await subscribeToPush()) refreshRestNotifications();
}

export function refreshRestNotifications() {
  if (!("serviceWorker" in navigator)) return;
  const enabled = lockScreenEnabled() && "Notification" in window && Notification.permission === "granted";
  void navigator.serviceWorker.ready.then(reg => reg.active?.postMessage({
    type: "rest-refresh", foreground: !document.hidden, mode: enabled ? getRestAlertMode() : null,
  })).catch(() => {});
}

/** Call once when Forge starts. */
export function startRestNotifications() {
  if (!lockScreenEnabled() || !("Notification" in window) || !("serviceWorker" in navigator)) return;
  watchRestNotifications();
  void renewPush();
}

function watchRestNotifications() {
  if (!lockScreenEnabled() || listening || !("Notification" in window) || !("serviceWorker" in navigator)) return;
  listening = true;
  let tick: ReturnType<typeof setInterval> | undefined;
  liveQuery(async () => {
    const session = await getActiveSession();
    if (session) await listSessionLogs(session.id);
    return session;
  }).subscribe(session => {
    clearInterval(tick);
    refreshRestNotifications();
    if (session && lockScreenEnabled() && parseRestTimer(session.restTimer).status !== "running") {
      tick = setInterval(() => {
        if (lockScreenEnabled()) refreshRestNotifications();
      }, 60000);
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refreshRestNotifications();
  });
  window.addEventListener("online", () => {
    refreshRestNotifications();
    void renewPush();
  });
  window.addEventListener("storage", refreshRestNotifications);
  navigator.serviceWorker.addEventListener("controllerchange", refreshRestNotifications);
}

export async function setLockScreen(enabled: boolean) {
  if (!enabled) {
    localStorage.removeItem(preference);
    refreshRestNotifications();
    return;
  }
  if (!window.isSecureContext || !("Notification" in window) || !("serviceWorker" in navigator))
    throw new Error("Open Forge over HTTPS in a browser with notification support.");
  if (await Notification.requestPermission() !== "granted")
    throw new Error("Allow notifications for Forge in your browser settings.");
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg?.active) throw new Error("Wait for Forge to finish installing, then try again.");
  // A persistent notification is still useful without Web Push.
  const push = await subscribeToPush();
  localStorage.setItem(preference, "on");
  watchRestNotifications();
  refreshRestNotifications();
  return push;
}
