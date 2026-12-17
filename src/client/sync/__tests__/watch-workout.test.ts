import { afterEach, expect, it, vi } from "vitest";
import type { PendingWrite, SessionSetLog } from "../../../shared";
import { followWatchWorkout, hasWorkoutWrites, watchLogChanges } from "../watch-workout";
import { forgeDB } from "../../db/forge-db";

vi.mock("../../db/forge-db", () => ({
  forgeDB: {
    sessions: { get: vi.fn(), update: vi.fn() },
    pendingWrites: { toArray: vi.fn() },
    sessionSetLogs: {
      where: () => ({ equals: () => ({ toArray: async () => [] }) }),
      bulkPut: vi.fn(),
    },
    transaction: (...args: unknown[]) => (args.at(-1) as () => Promise<number>)(),
  },
}));

const log = {
  id: "watch", sessionId: "active", plannedSetId: "first", performedExerciseId: "squat",
  reps: 8, status: "logged", restAfterSec: null,
} as SessionSetLog;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("replaces only conflicting planned slots and preserves extras and other exercises", () => {
  const local = [
    { ...log, id: "phone" },
    { ...log, id: "other", performedExerciseId: "press" },
    { ...log, id: "extra", plannedSetId: null },
  ];
  expect(watchLogChanges(local, [log])).toEqual({ remove: ["phone"], put: [log] });
  expect(watchLogChanges([log], [log])).toEqual({ remove: [], put: [] });
});

it("backfills previous rest without replacing edited reps", () => {
  expect(watchLogChanges([log], [{ ...log, reps: 9, restAfterSec: 30 }]).put)
    .toEqual([{ ...log, restAfterSec: 30 }]);
});

it("pins the session for pending edits and deletions, independently of unrelated writes", () => {
  const deleted = { entity: "session_log", op: "delete", payload: { id: "x", sessionId: "active" } } as PendingWrite;
  expect(hasWorkoutWrites("active", [deleted])).toBe(true);
  expect(hasWorkoutWrites("other", [deleted])).toBe(false);
  expect(hasWorkoutWrites("active", [{ entity: "session", payload: { id: "active" } } as PendingWrite])).toBe(true);
});

it("retries after a racing local write, commits logs and timer, and stops on unmount", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  vi.stubGlobal("document", new EventTarget());
  vi.stubGlobal("navigator", { onLine: true });
  vi.mocked(forgeDB.sessions.get).mockResolvedValue({ status: "in_progress", updatedAt: 1 } as never);
  vi.mocked(forgeDB.pendingWrites.toArray).mockResolvedValue([])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([{ entity: "session_log", payload: log } as PendingWrite]);
  const fetch = vi.fn(async () => Response.json({ updatedAt: 2, restTimer: "timer", logs: [log] }));
  vi.stubGlobal("fetch", fetch);
  const stop = followWatchWorkout("active");
  await vi.advanceTimersByTimeAsync(1);
  expect(forgeDB.sessions.update).not.toHaveBeenCalled();
  expect(forgeDB.sessionSetLogs.bulkPut).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(4000);
  expect(forgeDB.sessions.update).toHaveBeenCalledWith("active", { restTimer: "timer", updatedAt: 2 });
  expect(forgeDB.sessionSetLogs.bulkPut).toHaveBeenCalledWith([log]);
  await vi.advanceTimersByTimeAsync(4000);
  expect(fetch).toHaveBeenLastCalledWith("/api/v1/sessions/active/watch-state?since=2", expect.anything());
  stop();
  await vi.advanceTimersByTimeAsync(4000);
  expect(fetch).toHaveBeenCalledTimes(3);
});
