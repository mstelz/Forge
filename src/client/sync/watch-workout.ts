import type { PendingWrite, SessionSetLog } from "../../shared";
import { forgeDB } from "../db/forge-db";

type WatchState = { restTimer: string | null; updatedAt: number; logs: SessionSetLog[] };

export function hasWorkoutWrites(sessionId: string, writes: PendingWrite[]) {
  return writes.some(({ entity, payload }) =>
    entity === "session_log" ? payload.sessionId === sessionId :
      (entity === "session" || entity === "session_times") && payload.id === sessionId);
}

function slot(log: SessionSetLog) {
  return log.plannedSetId && log.status !== "extra" ? log.performedExerciseId + ":" + log.plannedSetId : null;
}

// A simultaneous phone submission can have a different UUID for the same
// planned slot. Once its outbox settles, use the id accepted by the server.
export function watchLogChanges(local: SessionSetLog[], remote: SessionSetLog[]) {
  const localById = new Map(local.map(log => [log.id, log]));
  const remoteIds = new Set(remote.map(log => log.id));
  const slots = new Set(remote.map(slot).filter(Boolean));
  const remove = local.filter(log => !remoteIds.has(log.id) && slots.has(slot(log))).map(log => log.id);
  const put: SessionSetLog[] = [];
  for (const log of remote) {
    const existing = localById.get(log.id);
    if (!existing) put.push(log);
    else if (existing.restAfterSec == null && log.restAfterSec != null) {
      put.push({ ...existing, restAfterSec: log.restAfterSec });
    }
  }
  return { remove, put };
}

async function refresh(sessionId: string, since: number, signal: AbortSignal) {
  const before = await forgeDB.sessions.get(sessionId);
  if (before?.status !== "in_progress" || hasWorkoutWrites(sessionId, await forgeDB.pendingWrites.toArray())) return since;
  const response = await fetch(`/api/v1/sessions/${sessionId}/watch-state?since=${since}`, {
    cache: "no-store", signal,
  });
  if (response.status !== 200) return since;
  const state: WatchState = await response.json();
  if (state.logs.some(log => log.sessionId !== sessionId)) return since;

  return forgeDB.transaction("rw", forgeDB.sessions, forgeDB.sessionSetLogs, forgeDB.pendingWrites, async () => {
    // The phone may have logged a set, discarded the session or queued a
    // timer edit while the network request was in flight. Retry next poll.
    const current = await forgeDB.sessions.get(sessionId);
    if (signal.aborted || current?.status !== "in_progress" || current.updatedAt !== before.updatedAt ||
        hasWorkoutWrites(sessionId, await forgeDB.pendingWrites.toArray())) return since;

    const local = await forgeDB.sessionSetLogs.where("sessionId").equals(sessionId).toArray();
    const { remove, put } = watchLogChanges(local, state.logs);
    if (remove.length) await forgeDB.sessionSetLogs.bulkDelete(remove);
    if (put.length) await forgeDB.sessionSetLogs.bulkPut(put);
    if (current.restTimer !== state.restTimer) {
      await forgeDB.sessions.update(sessionId, { restTimer: state.restTimer, updatedAt: state.updatedAt });
    }
    return state.updatedAt;
  });
}

export function followWatchWorkout(sessionId: string) {
  let since = 0;
  let timer: number | undefined;
  let request: AbortController | undefined;
  async function poll() {
    window.clearTimeout(timer);
    if (document.hidden || !navigator.onLine || request) return;
    const controller = new AbortController();
    request = controller;
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    try {
      since = await refresh(sessionId, since, controller.signal);
    } catch {
      // A failed request leaves the cursor unchanged for the next poll.
    } finally {
      window.clearTimeout(timeout);
      if (request === controller) {
        request = undefined;
        timer = window.setTimeout(poll, 4000);
      }
    }
  }
  document.addEventListener("visibilitychange", poll);
  window.addEventListener("online", poll);
  void poll();
  return () => {
    document.removeEventListener("visibilitychange", poll);
    window.removeEventListener("online", poll);
    window.clearTimeout(timer);
    request?.abort();
    request = undefined;
  };
}
