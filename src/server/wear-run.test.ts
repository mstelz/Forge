import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

it("imports an offline run once and serves its route only to the owner", () => {
  const output = execFileSync("bun", ["-e", `
    import assert from "node:assert/strict";
    import { createHash } from "node:crypto";
    import { sqlite } from "./src/db/client";
    import { LiveStructureSchema, SessionSchema, SessionSetLogSchema } from "./src/shared";
    import app from "./src/server/index";
    const request = (path, token, body) => app.fetch(new Request("http://localhost/api/v1/" + path, {
      method: body ? "POST" : "GET", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }));
    const run = {
      id: crypto.randomUUID(), startedAt: 1000, endedAt: 121000, durationSec: 100,
      distanceM: 345.6, avgHeartRate: 124.5, points: [{lat:41.1,lon:-72.2,at:1234}],
      intervals: [{kind:"run",durationSec:80,distanceM:300},{kind:"walk",durationSec:20,distanceM:45.6}]
    };
    const legacy = "b".repeat(64);
    sqlite.run("INSERT INTO wear_device(id,token_hash) VALUES(1,?)",["v2:"+createHash("sha256").update(legacy).digest("hex")]);
    assert.equal((await request("wear/workout",legacy)).status,200);
    assert.equal((await request("wear/runs",legacy,run)).status,401);
    const {code} = await (await request("wear/code","admin",{})).json();
    const {token} = await (await request("wear/pair","",{code})).json();
    const upload = body => request("wear/runs",token,body);
    const details = "sessions/"+run.id+"/run";
    assert.equal((await request(details,"admin")).status,404);
    for (const bad of [
      {distanceM:-1}, {avgHeartRate:400}, {points:[{lat:95,lon:0,at:1001}]},
      {points:Array(10001).fill(run.points[0])}, {intervals:Array(1001).fill(run.intervals[0])},
      {points:[{lat:0,lon:0,at:2000},run.points[0]]}
    ]) assert.equal((await upload({...run,...bad})).status,400);
    const since = Date.now();
    const first = await upload(run);
    assert.equal(first.status,201);
    assert.deepEqual(await first.json(),{id:run.id});
    assert.equal((await upload(run)).status,200);
    assert.equal((await upload({...run,distanceM:123})).status,409);
    assert.equal((await request(details,token)).status,401);
    assert.equal((await request(details,"")).status,401);
    const saved = await request(details,"admin");
    assert.match(saved.headers.get("cache-control"),/no-store/);
    assert.deepEqual(await saved.json(),run);
    const {sessions} = await (await request("sessions?since="+since,"admin")).json();
    const {logs} = await (await request("sessions/logs?since="+since,"admin")).json();
    assert.equal(sessions.length,1);
    assert.equal(logs.length,1);
    const session = SessionSchema.parse(sessions[0]);
    const log = SessionSetLogSchema.parse(logs[0]);
    assert.equal(session.status,"finished");
    assert.equal(session.endedAt,run.endedAt);
    const plan = JSON.parse(session.liveStructure);
    LiveStructureSchema.parse(plan);
    assert.equal(plan.runId,run.id);
    assert.equal(plan.blocks[0].items[0].setTargets[0].id,log.plannedSetId);
    assert.equal(log.durationSec,run.durationSec);
    assert.equal(log.distanceM,run.distanceM);
    assert.equal(log.loggedAt,run.endedAt);
    assert.doesNotMatch(JSON.stringify({sessions,logs}), /avgHeartRate|points/);
    sqlite.run("DELETE FROM sessions WHERE id=?", [run.id]);
    assert.equal((await request(details,"admin")).status,404);
    console.log("verified");
  `], { encoding: "utf8", env: { ...process.env, FORGE_DB_PATH: ":memory:", FORGE_TOKEN: "admin" } });
  expect(output).toContain("verified");
});
