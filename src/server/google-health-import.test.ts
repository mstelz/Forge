import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

it("imports Google summaries and local weigh-in dates without replaying Android or Forge records", () => {
  const output = execFileSync("bun", ["-e", `
    import assert from "node:assert/strict";
    import { sqlite } from "./src/db/client";
    import { migrateForge } from "./src/db/migrations";
    import { healthImporter } from "./src/server/health-import";
    import { syncGoogleHealth } from "./src/server/google-health-import";
    migrateForge();
    const phone = healthImporter();
    const source = "com.sec.android.app.shealth";
    const startTime = "2026-04-07T01:00:00Z";
    const endTime = "2026-04-07T01:30:00Z";
    const startedAt = Date.parse(startTime);
    const endedAt = Date.parse(endTime);
    const since = startedAt - 1000;
    const until = endedAt + 1000;
    const dataSource = { platform: "HEALTH_CONNECT", application: {packageName: source} };
    const run = {
      name: "users/123/dataTypes/exercise/dataPoints/run1", dataSource,
      exercise: { exerciseType: "RUNNING", interval: {startTime, endTime},
        metricsSummary: {distanceMillimeters: 5000000, averageHeartRateBeatsPerMinute:"143"} }
    };
    const weight = {dataSource, weight:{weightGrams:78900, sampleTime:{physicalTime:startTime,utcOffset:"-21600s"}}};
    const hidden = {platform: "HEALTH_CONNECT"};
    const forgeStart = startedAt+100;
    sqlite.run("INSERT INTO sessions (id,status,source_type,live_structure,started_at,ended_at,created_at,updated_at) VALUES (?,'finished','freeform','{}',?,?,1,1)",[crypto.randomUUID(),forgeStart,endedAt]);
    const own = {...run, name:"own", dataSource:hidden,
      exercise:{...run.exercise,interval:{startTime:new Date(forgeStart).toISOString(),endTime}}};
    let calls = 0;
    globalThis.fetch = async (url, opts) => {
      calls++;
      assert.equal(opts.headers.Authorization,"Bearer test");
      assert.equal(url.origin,"https://health.googleapis.com");
      assert.equal(url.searchParams.get("dataSourceFamily"), "users/me/dataSourceFamilies/all-sources");
      if(url.pathname.endsWith("/weight/dataPoints")) {
        assert.match(url.searchParams.get("filter"), /weight.sample_time.physical_time/);
        return Response.json({dataPoints:[weight]});
      }
      assert.match(url.searchParams.get("filter"), /exercise.interval.civil_start_time/);
      if(url.searchParams.get("pageToken") === "next") return Response.json({dataPoints:[run]});
      return Response.json({dataPoints:[own,{...run, dataSource:{application:{packageName:"app.forge.phone"}}}], nextPageToken:"next"});
    };
    const sync = (at=until) => syncGoogleHealth("test",since,at);
    assert.equal(await sync(),2);
    assert.equal(calls,3);
    assert.equal(await sync(until+1),0);
    const summary = () => JSON.parse(sqlite.query("SELECT live_structure FROM sessions WHERE title='Run'").get().live_structure).healthConnect;
    assert.deepEqual(summary(),{provider:"google",kind:"run",source,distanceM:5000,avgHeartRate:143,durationSec:1800});
    const log = sqlite.query("SELECT * FROM weight_logs").get();
    assert.equal(log.weight_kg,78.9);
    assert.equal(log.date,"2026-04-06");
    assert.equal(log.note,"Google Health");
    assert.equal(phone([
      {source,kind:"run",startedAt,endedAt,externalId:"android",modifiedAt:until,distanceM:null,avgHeartRate:null},
      {source,kind:"weight",startedAt,endedAt:startedAt,externalId:"android-w",modifiedAt:until,weightKg:78.9}
    ]),0);
    run.exercise.updateTime = new Date(until).toISOString();
    run.exercise.metricsSummary.distanceMillimeters = 6000000;
    assert.equal(await sync(until+2),1);
    assert.equal(summary().distanceM,6000);
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(syncGoogleHealth("test",since,until,abort.signal),{name:"AbortError"});
    globalThis.fetch = async () => Response.json({nextPageToken:"same"});
    await assert.rejects(sync(),/Repeated/);
    globalThis.fetch = async () => new Response("private",{status:403});
    await assert.rejects(sync(),{message:"Google Health request failed (403)"});
    console.log("verified");
  `], { encoding: "utf8", env: { ...process.env, FORGE_DB_PATH: ":memory:" } });
  expect(output).toContain("verified");
});
