import { afterEach, expect, it, vi } from "vitest";
import { forgeDB } from "../../db/forge-db";
import { enqueue } from "../../db/mutations";
import { flushNow } from "../flusher";

vi.mock("../../db/forge-db", async () => {
  const { createFakeForgeDB } = await import("../../db/__tests__/fake-forge-db");
  return { forgeDB: createFakeForgeDB() };
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  for (const entry of await forgeDB.pendingWrites.toArray()) {
    await forgeDB.pendingWrites.delete(entry.id);
  }
});

async function queueWorkout() {
  const writes = [
    enqueue("session", "create", { id: "lower", status: "in_progress" }),
    enqueue("session_log", "create", { id: "set", sessionId: "lower", reps: 10 }),
    enqueue("session", "update", { id: "lower", status: "finished", endedAt: 1000 }),
  ];
  for (const write of writes) await forgeDB.pendingWrites.add(write);
  return writes.map(w => w.id);
}

it("keeps the workout, set and finish through a batch conflict and retries after backoff", async () => {
  vi.useFakeTimers();
  const ids = await queueWorkout();
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ results: ids.map((id, i) => ({
      id, status: "conflict", code: i === 0 ? 409 : 404,
    })) }))
    .mockResolvedValueOnce(Response.json({ results: ids.map(id => ({ id, status: "ok" })) }));
  vi.stubGlobal("fetch", fetch);
  await flushNow();
  expect((await forgeDB.pendingWrites.toArray()).map(w => w.id)).toEqual(ids);
  await flushNow();
  expect(fetch).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1000);
  await flushNow();
  expect(JSON.parse(fetch.mock.calls[1]![1].body).writes.map((w: {id: string}) => w.id)).toEqual(ids);
  expect(await forgeDB.pendingWrites.count()).toBe(0);
});

it("holds dependent requests during fallback backoff and accepts confirmed replays", async () => {
  vi.useFakeTimers();
  await queueWorkout();
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ error: "in_progress_exists", id: "upper" }, { status: 409 }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ error: "id_conflict", id: "lower" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ error: "id_conflict", id: "set" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ error: "finished" }, { status: 409 }));
  vi.stubGlobal("fetch", fetch);
  await flushNow();
  await flushNow();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(await forgeDB.pendingWrites.count()).toBe(3);
  vi.advanceTimersByTime(1000);
  await flushNow();
  expect(await forgeDB.pendingWrites.count()).toBe(0);
});

it.each([
  ["session", "update", 404, "not_found"],
  ["session_log", "create", 404, "not_found"],
  ["session_log", "create", 409, "slot_taken"],
  ["session_log", "update", 404, "not_found"],
] as const)("retains rejected %s %s requests (%i)", async (entity, op, status, error) => {
  const entry = enqueue(entity, op, { id: "record", sessionId: "lower", status: "finished" });
  await forgeDB.pendingWrites.add(entry);
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ error }, { status })));
  await flushNow();
  expect(await forgeDB.pendingWrites.get(entry.id)).toMatchObject({ lastError: error });
});
