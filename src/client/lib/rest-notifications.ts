import { parseRestTimer } from "../pages/workout/logger/structure";
import { liveQuery } from "dexie";
import { getActiveSession, listSessionLogs } from "../db/queries";
import { getRestAlertMode } from "./rest-alert";

const preference = "forge:lock-screen-rest";
export function lockScreenEnabled() {
  try { return localStorage.getItem(preference) === "on"; }
  catch { return false; }
}
let listening = false;

export function refreshRestNotifications() {
  if (!("serviceWorker" in navigator)) return;
  const enabled = lockScreenEnabled() && "Notification" in window && Notification.permission === "granted";
  void navigator.serviceWorker.ready.then(reg => reg.active?.postMessage({
    type: "rest-refresh", foreground: !document.hidden, mode: enabled ? getRestAlertMode() : null,
  })).catch(() => {});
}

export function watchRestNotifications() {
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
  window.addEventListener("online", refreshRestNotifications);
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
  let push = false;
  try {
    const response = await fetch("/api/v1/rest-push", { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error();
    const { publicKey } = await response.json();
    await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
    push = true;
  } catch { /* A persistent notification is still useful without Web Push. */ }
  localStorage.setItem(preference, "on");
  watchRestNotifications();
  refreshRestNotifications();
  return push;
}
