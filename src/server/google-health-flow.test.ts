import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

it("imports through the mounted OAuth callback, survives retries and keeps credentials out of exports", ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), "forge-e28a35083f46269e-google-health-"));
  onTestFinished(() => rmSync(dir, {recursive:true,force:true}));
  const env = {...process.env, FORGE_DB_PATH:join(dir,"forge.db"), FORGE_TOKEN:"test",
    GOOGLE_HEALTH_CLIENT_ID:"", GOOGLE_HEALTH_CLIENT_SECRET:"",
    GOOGLE_HEALTH_REDIRECT_URI:"", GOOGLE_HEALTH_ENCRYPTION_KEY:""};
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
    const client = {clientId:"mock.apps.googleusercontent.com",clientSecret:"mock-secret"};
    const setup = (body,source=origin,token="test") => app.fetch(new Request(origin+"/api/v1/"+prefix+"setup",{
      method:"POST",headers:{Origin:source,Authorization:"Bearer "+token,"Content-Type":"application/json"},
      body:JSON.stringify(body)
    }));
    assert.equal((await setup(client,origin,"bad")).status,401);
    assert.equal((await setup(client,"http://192.168.1.4")).status,400);
    assert.equal((await setup({...client,clientSecret:""})).status,400);
    assert.equal((await read(prefix+"status")).configured,false);
    const connect = await setup(client);
    assert.equal(connect.status,200);
    const {statSync}=await import("node:fs");
    assert.equal(statSync(process.env.FORGE_DB_PATH+".google-health.key").mode & 0o777,0o600);
    const {sqlite}=await import("./src/db/client");
    assert.doesNotMatch(JSON.stringify(sqlite.query("SELECT * FROM google_health_client").get()),/mock-secret/);
    const cookie = connect.headers.get("set-cookie").split(";")[0];
    const auth = new URL((await connect.json()).url);
    assert.equal(auth.searchParams.get("redirect_uri"),origin+"/api/v1/google-health/callback");
    assert.equal(auth.searchParams.get("client_id"),client.clientId);
    assert.ok(!auth.href.includes(client.clientSecret));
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
    assert.equal((await setup(client)).status,409);
    assert.doesNotMatch(JSON.stringify(await read(prefix+"status")),/mock-secret/);
    const {sessions} = await read("sessions");
    assert.equal(sessions.length,1);
    assert.equal(JSON.parse(sessions[0].liveStructure).healthConnect.distanceM,3000);
    const {logs} = await read("profile/weight-logs");
    assert.deepEqual(logs.map(log => log.weightKg),[70]);
    console.log("complete");
  `], {encoding:"utf8",env});
  expect(output).toContain("complete");
  expect(output).not.toContain("mock-code");
  const restart = execFileSync("bun", ["-e", `
    import assert from "node:assert/strict";
    import app from "./src/server/index";
    const origin = "http://localhost:8080";
    const call = path => app.fetch(new Request(origin+"/api/v1/google-health/"+path, {
      method:"POST", headers:{Authorization:"Bearer test","Content-Type":"application/json",Origin:origin}
    }));
    let refreshed=false;
    globalThis.fetch = async (url, init) => {
      const path = new URL(url).pathname;
      if (path === "/token") {
        assert.equal(init.body.get("client_secret"),"mock-secret");
        assert.equal(init.body.get("refresh_token"),"mock-refresh");
        refreshed=true;
        return Response.json({access_token:"mock-new",expires_in:3600});
      }
      if (path === "/revoke") return new Response("");
      if (path.endsWith("/dataPoints")) return Response.json({});
      throw new Error("Unexpected request");
    };
    assert.equal((await call("sync")).status,200);
    assert.ok(refreshed);
    assert.equal((await call("disconnect")).status,204);
    console.log("restarted");
  `], {encoding:"utf8",env});
  expect(restart).toContain("restarted");
});
