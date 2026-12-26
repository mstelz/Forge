import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

it("distinguishes blocked workouts from replays and preserves a retried set exactly once", () => {
  const output = execFileSync("bun", ["-e", `
    import assert from "node:assert/strict";
    import app from "./src/server/index";
    const uuid = () => crypto.randomUUID();
    const request = async (path, body, expected = 200) => {
      const res = await app.fetch(new Request("http://localhost/api/v1/" + path, {
        method: body ? "POST" : "GET",
        headers: { Authorization: "Bearer admin", "Content-Type": "application/json" },
        body: JSON.stringify(body)
      }));
      assert.equal(res.status, expected);
      return res.json();
    };
    const batch = async (...writes) => (await request("sync", { writes })).results;
    const write = (entity, op, payload) => ({ id: uuid(), entity, op, payload, createdAt: 1 });
    const start = id => write("session", "create", { id, sourceType: "freeform", liveStructure: '{"blocks":[]}' });
    const finish = id => write("session", "update", { id, status: "finished", endedAt: Date.now() });
    const first = uuid(), second = uuid();
    const set = { id: uuid(), sessionId: second, order: 0, loggedAt: Date.now(), reps: 10, weightKg: 60,
      exerciseId: uuid(), performedExerciseId: uuid(), sessionItemId: uuid(),
      plannedSetId: uuid(), status: "logged", setType: "normal" };
    const workout = [start(second), write("session_log", "create", set), finish(second)];
    assert.equal((await batch(start(first)))[0].status, "ok");
    const blocked = await batch(...workout);
    assert.deepEqual(blocked.map(r => r.code), [409, 404, 404]);
    assert.equal(blocked[0].detail, "in_progress_exists");
    assert.equal((await request("sessions/" + first)).status, "in_progress");
    await batch(finish(first));
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.deepEqual((await batch(...workout)).map(r => r.status), ["ok", "ok", "ok"]);
    }
    const [collision] = await batch(write("session_log", "create", { ...set, id: uuid() }));
    assert.equal(collision.detail, "slot_taken");
    assert.equal((await request("sessions/" + second)).status, "finished");
    const path = "sessions/" + second + "/logs";
    assert.deepEqual(await request(path, set, 409), { error: "id_conflict", id: set.id });
    assert.equal((await request(path, { ...set, id: uuid() }, 409)).error, "finished");
    const {logs} = await request("sessions/logs");
    assert.equal(logs.length, 1);
    assert.equal(logs[0].id, set.id);
    assert.equal(logs[0].reps, 10);
    console.log("verified");
  `], { encoding: "utf8", env: { ...process.env, FORGE_DB_PATH: ":memory:", FORGE_TOKEN: "admin" } });
  expect(output).toContain("verified");
});
