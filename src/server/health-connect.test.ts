import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

it("isolates phone credentials and pages only finished workout summaries, including delayed writes", () => {
  const output = execFileSync("bun", ["-e", `
    import assert from "node:assert/strict";
    import { sqlite } from "./src/db/client";
    import { saveRun } from "./src/server/wear-run";
    import app from "./src/server/index";
    const request = (path, token, method = "GET", body) => app.fetch(new Request("http://localhost/api/v1/" + path, {
      method, headers: {Authorization: "Bearer " + token, "Content-Type":"application/json"}, body: JSON.stringify(body)
    }));
    const hc = "health-connect/";
    const pair = async base => {
      const {code} = await (await request(base+"code","admin","POST")).json();
      const {token} = await (await request(base+"pair","","POST",{code})).json();
      assert.equal((await request(base+"pair","","POST",{code})).status,401);
      return token;
    };
    assert.equal((await request(hc+"code","","POST")).status,401);
    const watch = await pair("wear/");
    const phone = await pair(hc);
    const page = async after => (await request(hc+"workouts?after="+after,phone)).json();
    assert.equal((await request(hc+"workouts",watch)).status,401);
    assert.equal((await request("wear/workout",phone)).status,401);
    assert.equal((await request(hc+"workouts?after=-1",phone)).status,400);
    const uuid = () => crypto.randomUUID();
    const run = {id:uuid(), startedAt:1000, endedAt:101000,durationSec:90,distanceM:300,
      points:[{lat:40,lon:1,at:1001}],intervals:[],avgHeartRate:120};
    saveRun(run);
    const first = await page(0);
    assert.deepEqual(first.workouts,[{id:run.id,kind:"run",startedAt:1000,endedAt:101000,
      durationSec:90,distanceM:300,version:first.next}]);
    const create = () => {
      const id = uuid();
      sqlite.run("INSERT INTO sessions (id,status,source_type,live_structure,started_at,ended_at,created_at,updated_at) VALUES (?,'finished','freeform','{}',1,30001,1,1)",[id]);
      return id;
    };
    const log = id => sqlite.run("INSERT INTO session_set_logs (id,session_id,performed_exercise_id,exercise_id,session_item_id,[order],reps,set_type,status,logged_at) VALUES (?,?,?,?,?,0,8,'normal','logged',2)",[uuid(),id,uuid(),"press",uuid()]);
    const late = create();
    const archived = create();
    log(archived);
    sqlite.run("UPDATE sessions SET archived_at=1 WHERE id=?",[archived]);
    assert.deepEqual(await page(first.next),{workouts:[],more:false,next:first.next});
    for(let i=0;i<51;i++) log(create());
    const second = await page(first.next);
    assert.equal(second.more,true);
    assert.equal(second.workouts.length,50);
    const third = await page(second.next);
    assert.equal(third.workouts.length,1);
    assert.equal(third.more,false);
    log(late);
    const fourth = await page(third.next);
    assert.deepEqual(fourth.workouts,[{id:late,kind:"strength",startedAt:1,endedAt:30001,durationSec:30,distanceM:null,version:fourth.next}]);
    sqlite.run("UPDATE sessions SET ended_at=60001 WHERE id=?",[late]);
    assert.equal((await page(fourth.next)).workouts[0].durationSec,60);
    assert.equal((await request(hc+"device","admin","DELETE")).status,204);
    assert.equal((await request(hc+"workouts",phone)).status,401);
    assert.equal((await request("wear/workout",watch)).status,200);
    console.log("verified");
  `], { encoding: "utf8", env: { ...process.env, FORGE_DB_PATH: ":memory:", FORGE_TOKEN: "admin" } });
  expect(output).toContain("verified");
});

it("imports phone summaries and weights idempotently, protects local changes and prevents export loops", () => {
  const output = execFileSync("bun", ["-e", `
    import assert from "node:assert/strict";
    import { sqlite } from "./src/db/client";
    import app from "./src/server/index";
    const hc = "health-connect/";
    const request = (path, token, body) => app.fetch(new Request("http://localhost/api/v1/" + path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }));
    const pair = async () => {
      const { code } = await (await request(hc+"code", "admin", {})).json();
      return (await (await request(hc+"pair", "", { code })).json()).token;
    };
    const legacy = await pair();
    sqlite.run("UPDATE health_device SET token_hash = replace(token_hash,'health2:','health:')");
    assert.equal((await request(hc+"workouts", legacy)).status, 200);
    assert.equal((await request(hc+"import", legacy, {records:[]})).status, 403);
    const token = await pair();
    const send = records => request(hc+"import", token, { records });
    const accept = async (records, accepted) => {
      const res = await send(records);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { accepted });
    };
    const run = {source:"com.sec.android.app.shealth", externalId:"a", modifiedAt:500000,
      startedAt:1000, endedAt:301000, kind:"run", distanceM:1000, avgHeartRate:125, weightKg:null};
    const weight = { ...run, kind:"weight", externalId:"b", endedAt:1000, date:"1969-12-31",
      distanceM:null, avgHeartRate:null, weightKg:65.7 };
    const lift = {...run, kind:"strength", externalId:"c", distanceM:null};
    assert.equal((await request(hc+"import", legacy, {records:[run]})).status, 401);
    for (const invalid of [{...run, source:"app.forge.phone"}, {...run, endedAt:0},
      {...weight, weightKg:-1}, {...weight, date:"2026-02-31"}, {...run, avgHeartRate:500}]) {
      assert.equal((await send([run, invalid])).status,400);
    }
    assert.equal((await send(Array(101).fill(run))).status,400);
    const since = Date.now();
    const batch = [run, weight, lift, {...run, source:"org.other", kind:"cycle"}, {...run, externalId:"d", kind:"walk"}];
    await accept([{...run,distanceM:null,avgHeartRate:null}],1);
    await accept([{...run,avgHeartRate:null}],1);
    await accept(batch,5);
    await accept(batch,0);
    const read = async path => (await request(path+"?since="+since,"admin")).json();
    const {sessions} = await read("sessions");
    assert.equal(sessions.length,4);
    const original = sessions.find(s => s.title === "Run");
    assert.deepEqual(JSON.parse(original.liveStructure), {blocks:[],healthConnect:{
      source:run.source, kind:"run", distanceM:1000, avgHeartRate:125, durationSec:300
    }});
    assert.deepEqual((await read("sessions/logs")).logs,[]);
    const weights = async () => (await read("profile/weight-logs")).logs;
    const [log] = await weights();
    assert.equal(log.date, weight.date);
    assert.equal(log.weightKg,65.7);
    assert.equal(log.profileId,(await read("profile")).profiles[0].id);
    const later = {...run,modifiedAt:600000,distanceM:1050,avgHeartRate:null};
    await accept([later,{...weight,modifiedAt:600000,weightKg:70}],2);
    await accept(batch,0);
    assert.equal((await weights())[0].id,log.id);
    assert.equal((await weights())[0].weightKg,70);
    const lookup = () => sqlite.query("SELECT * FROM sessions WHERE id=?").get(original.id);
    assert.equal(JSON.parse(lookup().live_structure).healthConnect.distanceM,1050);
    assert.equal(JSON.parse(lookup().live_structure).healthConnect.avgHeartRate,125);
    sqlite.run("UPDATE sessions SET title='edited' WHERE id=?", [original.id]);
    sqlite.run("DELETE FROM weight_logs WHERE id=?", [log.id]);
    sqlite.run("UPDATE sessions SET archived_at=1 WHERE title='Strength training'");
    await accept([run, weight, lift].map(r => ({...r, modifiedAt:700000})),0);
    assert.equal(lookup().title,"edited");
    assert.equal((await weights()).length,0);
    sqlite.run("INSERT INTO session_set_logs (id,session_id,performed_exercise_id,exercise_id,session_item_id,[order],reps,set_type,status,logged_at) VALUES (?,?,?,?,?,0,8,'normal','logged',2)",
      [crypto.randomUUID(),original.id,crypto.randomUUID(),"press",crypto.randomUUID()]);
    assert.deepEqual((await (await request(hc+"workouts",token)).json()).workouts,[]);
    console.log("verified imports");
  `], { encoding: "utf8", env: { ...process.env, FORGE_DB_PATH: ":memory:", FORGE_TOKEN: "admin" } });
  expect(output).toContain("verified imports");
});

it("skips phone duplicates from a previous cloud import without merging distinct phone records", () => {
  const output = execFileSync("bun", ["-e", `
    import assert from "node:assert/strict";
    import { createHash } from "node:crypto";
    import { sqlite } from "./src/db/client";
    import { healthImporter } from "./src/server/health-import";
    import "./src/server/index";
    assert.equal(sqlite.query("SELECT name FROM sqlite_master WHERE name LIKE 'google_health_%'").get(), null);
    sqlite.exec("CREATE TABLE health_import_events (id TEXT PRIMARY KEY, provider TEXT, event_key TEXT)");
    const record = {source:"example.health", externalId:"a", modifiedAt:500000,
      startedAt:1000, endedAt:301000, kind:"run", distanceM:1000, avgHeartRate:125};
    const key = createHash("sha256").update(JSON.stringify([record.source,record.kind,1000,301000])).digest("hex");
    sqlite.run("INSERT INTO health_import_events VALUES ('old','google',?)",[key]);
    const save = healthImporter();
    assert.equal(save([record]),0);
    assert.equal(save([{...record, startedAt:2000}]),1);
    assert.equal(save([{...record, startedAt:2000, externalId:"b"}]),1);
    console.log("ok");
  `], { encoding: "utf8", env: { ...process.env, FORGE_DB_PATH: ":memory:" } });
  expect(output).toContain("ok");
});
