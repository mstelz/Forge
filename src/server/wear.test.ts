import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

it("pairs one read-only watch with a short-lived code and revokes its access", () => {
  const output = execFileSync("bun", ["-e", `
    import assert from "node:assert/strict";
    import { sqlite } from "./src/db/client";
    import app from "./src/server/index";
    const request = (path, method, token, body) => app.fetch(new Request("http://localhost/api/v1/wear/" + path, {
      method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }));
    const issue = async () => {
      const res = await request("code", "POST", "admin");
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const {code} = await res.json();
      assert.match(code, /^[0-9]{6}$/);
      return code;
    };
    const pair = code => request("pair", "POST", "", {code});
    const read = token => request("timer", "GET", token);
    assert.equal((await request("code", "POST", "")).status, 401);
    assert.equal((await read("admin")).status, 401);
    assert.equal((await pair("12345")).status, 400);
    let code = await issue();
    const wrong = code === "000000" ? "000001" : "000000";
    for (let i = 0; i < 5; i++) assert.equal((await pair(wrong)).status, 401);
    assert.equal((await pair(code)).status, 401);
    code = await issue();
    const now = Date.now();
    Date.now = () => now + 300001;
    assert.equal((await pair(code)).status, 401);
    Date.now = () => now;
    code = await issue();
    const {token} = await (await pair(code)).json();
    assert.match(token, /^[a-f0-9]{64}$/);
    assert.equal((await pair(code)).status, 401);
    assert.equal((await request("code", "POST", token)).status, 401);
    assert.equal((await request("device", "DELETE", token)).status, 401);
    assert.deepEqual(await (await read(token)).json(), {deadline:null});
    sqlite.run("INSERT INTO sessions(id,status,source_type,live_structure,started_at,created_at,updated_at) VALUES ('a','in_progress','freeform','{}',1,1,1)");
    const timer = async rest => {
      sqlite.run("UPDATE sessions SET rest_timer = ?", [rest]);
      return (await read(token)).json();
    };
    const running = { status:"running", startedAt:now, durationSec:90 };
    assert.deepEqual(await timer("invalid"), {deadline:null});
    assert.deepEqual(await timer(JSON.stringify({...running,status:"paused"})), {deadline:null});
    assert.deepEqual(await timer(JSON.stringify({...running,startedAt:now-90000})), {deadline:null});
    assert.deepEqual(await timer(JSON.stringify(running)), {deadline:now+90000});
    sqlite.run("UPDATE sessions SET status = 'finished'");
    assert.deepEqual(await (await read(token)).json(), {deadline:null});
    const replacement = await issue();
    assert.equal((await read(token)).status, 200);
    const second = await (await pair(replacement)).json();
    assert.equal((await read(token)).status, 401);
    const pending = await issue();
    assert.equal((await request("device", "DELETE", "admin")).status, 204);
    assert.equal((await read(second.token)).status, 401);
    assert.equal((await pair(pending)).status, 401);
    console.log("verified");
  `], { encoding: "utf8", env: { ...process.env, FORGE_DB_PATH: ":memory:", FORGE_TOKEN: "admin" } });
  expect(output).toContain("verified");
});

it("logs the current superset once, mirrors rests, and protects edits from stale requests", () => {
  const output = execFileSync("bun", ["-e", `
    import assert from "node:assert/strict";
    import { createHash } from "node:crypto";
    import { sqlite } from "./src/db/client";
    import { SessionSetLogSchema } from "./src/shared/session-log";
    import app from "./src/server/index";
    const request = (path, token, body) => app.fetch(new Request("http://localhost/api/v1/" + path, {
      method: body ? "POST" : "GET", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }));
    const legacy = "f".repeat(64);
    sqlite.run("INSERT INTO wear_device(id,token_hash) VALUES(1,?)",[createHash("sha256").update(legacy).digest("hex")]);
    assert.equal((await request("wear/timer", legacy)).status, 200);
    assert.equal((await request("wear/workout", legacy)).status, 401);
    assert.equal((await request("wear/log", legacy, {})).status, 401);
    const {code} = await (await request("wear/code","admin",{})).json();
    const {token} = await (await request("wear/pair","",{code})).json();
    const read = async () => (await request("wear/workout", token)).json();
    assert.equal((await read()).sessionId, null);
    const uuid = () => crypto.randomUUID();
    const sessionId = uuid();
    const items = ["Bench", "Row"].map(exerciseId => ({
      performedExerciseId:uuid(), sessionItemId:uuid(), exerciseId, setCount:2,
      setTargets:[0,1].map(order => ({ id:uuid(), order, reps:8, setType:"normal" }))
    }));
    for (const {exerciseId} of items) sqlite.run("INSERT INTO exercises(id,name,type,created_at,updated_at) VALUES(?,?,'strength',1,1)", [exerciseId,exerciseId]);
    sqlite.run("INSERT INTO settings(id,weight_unit,created_at,updated_at) VALUES('settings','lb',1,1)");
    sqlite.run("INSERT INTO sessions(id,status,source_type,live_structure,started_at,created_at,updated_at) VALUES (?,'in_progress','freeform',?,1,1,1)",
      [sessionId,JSON.stringify({blocks:[{id:uuid(),type:"superset",restSec:45,items}]})]);
    const now = Date.now();
    Date.now = () => now;
    const first = await read();
    assert.equal(first.set.exercise,"Bench");
    assert.equal(first.set.unit,"lb");
    assert.equal(first.set.reps,8);
    const log = {sessionId,id:first.set.id,unit:"lb",weight:110.231,reps:7};
    assert.equal((await request("wear/log",token,{...log,reps:0})).status,400);
    const next = await (await request("wear/log",token,log)).json();
    assert.equal(next.set.exercise,"Row");
    assert.equal(next.deadline,now+45000);
    assert.equal((await request("wear/log",token,log)).status,409);
    const state = "sessions/"+sessionId+"/watch-state";
    const phone = await (await request(state,"admin")).json();
    assert.equal(phone.logs.length,1);
    const recorded = SessionSetLogSchema.parse(phone.logs[0]);
    assert.ok(Math.abs(recorded.weightKg - 50) < 0.001);
    assert.equal((await request("sessions/"+sessionId+"/logs","admin",{...recorded,id:uuid()})).status,409);
    assert.equal((await request(state+"?since="+phone.updatedAt,"admin")).status,204);
    const extend = {sessionId,deadline:next.deadline,action:"extend"};
    const extended = await (await request("wear/rest",token,extend)).json();
    assert.equal(extended.deadline,now+75000);
    assert.equal((await request("wear/rest",token,extend)).status,409);
    const skip = {sessionId,deadline:extended.deadline,action:"skip"};
    assert.equal((await (await request("wear/rest",token,skip)).json()).deadline,null);
    Date.now = () => now+5000;
    const second = await (await request("wear/log",token,{...log,id:next.set.id,weight:null})).json();
    assert.equal(second.set.exercise,"Bench");
    assert.equal(second.set.index,2);
    const refreshed = await (await request(state+"?since="+phone.updatedAt,"admin")).json();
    assert.equal(refreshed.logs[0].restAfterSec,5);
    assert.equal(refreshed.logs[1].enteredWeightUnit,null);
    sqlite.run("UPDATE exercises SET type='cardio'");
    assert.equal((await read()).set,null);
    assert.equal((await request("wear/log",token,{...log,id:second.set.id})).status,409);
    sqlite.run("UPDATE sessions SET status='finished'");
    assert.equal((await read()).sessionId,null);
    console.log("logged");
  `], { encoding: "utf8", env: { ...process.env, FORGE_DB_PATH: ":memory:", FORGE_TOKEN: "admin" } });
  expect(output).toContain("logged");
});
