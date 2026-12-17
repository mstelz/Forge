import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

it("imports through the mounted OAuth callback, survives retries and keeps credentials out of exports", () => {
  const output = execFileSync("bun", ["-e", `
    import assert from "node:assert/strict";
    import app from "./src/server/index";
    const origin = "http://localhost:8080";
    const request = (path, method = "GET", cookie = "") => app.fetch(new Request(origin+"/api/v1/"+path, {
      method, headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json", Authorization: "Bearer test" },
    }));
    const read = async path => {
      const response = await request(path);
      assert.equal(response.status, 200);
      return response.json();
    };
    const start = new Date(Date.now()-1000000).toISOString();
    const end = new Date(Date.now()-100000).toISOString();
    const prefix = "google-health/";
    const connect = await request(prefix+"connect", "POST");
    const cookie = connect.headers.get("set-cookie").split(";")[0];
    const auth = new URL((await connect.json()).url);
    const state = auth.searchParams.get("state");
    assert.ok(state);
    globalThis.fetch = async url => {
      const path = new URL(url).pathname;
      if (path === "/token") return Response.json({ access_token:"mock-access", refresh_token:"mock-refresh",
        expires_in:3600, scope:auth.searchParams.get("scope") });
      if (path.endsWith("/identity")) return Response.json({ healthUserId:"mock-account" });
      if (path.endsWith("/exercise/dataPoints")) return Response.json({dataPoints:[{
        name:"users/mock-account/dataTypes/exercise/dataPoints/1",
        exercise:{exerciseType:"RUNNING",interval:{startTime:start,endTime:end},metricsSummary:{distanceMillimeters:3000000}}
      }]});
      if (path.endsWith("/weight/dataPoints")) return Response.json({dataPoints:[{
        name:"users/mock-account/dataTypes/weight/dataPoints/2",weight:{sampleTime:{physicalTime:end},weightGrams:70000}
      }]});
      if (path === "/revoke") return new Response("");
      throw new Error("Unexpected outbound request");
    };
    const response = await request(prefix+"callback?code=mock-code&state="+state,"GET",cookie);
    assert.equal(response.headers.get("location"),"/settings?googleHealth=connected");
    for (let i=0; i<50; i++) {
      const status = await read(prefix+"status");
      if (status.error || status.lastSyncAt) break;
      await Bun.sleep(10);
    }
    assert.equal((await read(prefix+"status")).lastAccepted,2);
    assert.deepEqual(await (await request(prefix+"sync","POST")).json(),{accepted:0});
    const backup = JSON.stringify(await read("export"));
    assert.doesNotMatch(backup,/mock-(access|refresh|account|code|secret)/);
    assert.equal((await request(prefix+"disconnect","POST")).status,204);
    const {sessions} = await read("sessions");
    assert.equal(sessions.length,1);
    assert.equal(JSON.parse(sessions[0].liveStructure).healthConnect.distanceM,3000);
    const {logs} = await read("profile/weight-logs");
    assert.deepEqual(logs.map(log => log.weightKg),[70]);
    console.log("complete");
  `], {encoding:"utf8",env:{...process.env, FORGE_DB_PATH:":memory:", FORGE_TOKEN:"test",
    GOOGLE_HEALTH_CLIENT_ID:"mock-id", GOOGLE_HEALTH_CLIENT_SECRET:"mock-secret",
    GOOGLE_HEALTH_REDIRECT_URI:"http://localhost:8080/api/v1/google-health/callback",
    GOOGLE_HEALTH_ENCRYPTION_KEY:"ff".repeat(32)}});
  expect(output).toContain("complete");
  expect(output).not.toContain("mock-code");
});
