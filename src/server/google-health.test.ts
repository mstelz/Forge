import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

it("binds consent to one browser, verifies identity, refreshes encrypted credentials and disconnects", () => {
  const output = execFileSync("bun", ["-e", `
    import assert from "node:assert/strict";
    import { sqlite } from "./src/db/client";
    import { googleHealthRoutes } from "./src/server/google-health";
    const origin = "https://forge.example.org";
    const callback = origin + "/api/v1/google-health/callback";
    let account = "test-account";
    let refreshes = 0, revokes = 0;
    let permissions = "", challenge = "";
    const calls = [];
    const importer = async (token, since, until, signal) => {
      assert.equal(signal.aborted, false);
      calls.push([token,until-since]);
      return 4;
    };
    let app = googleHealthRoutes(importer);
    const request = (path, headers = {}) => app.request(origin + path, {
      headers: { Authorization: "Bearer admin", Origin: origin, "Content-Type":"application/json", ...headers },
      method: path.startsWith("/callback") || path === "/status" ? "GET" : "POST",
    });
    assert.equal((await request("/status",{Authorization:""})).status,401);
    assert.equal((await request("/connect")).status,503);
    process.env.GOOGLE_HEALTH_REDIRECT_URI=callback;
    app = googleHealthRoutes(importer);
    assert.equal((await request("/connect",{Origin:"https://evil.example.org"})).status,403);
    assert.equal((await request("/connect",{"Content-Type":"text/plain"})).status,415);
    globalThis.fetch = async (url, init) => {
      const fields = init.body;
      if (url === "https://health.googleapis.com/v4/users/me/identity") {
        assert.equal(init.headers.Authorization,"Bearer short-secret");
        return Response.json({healthUserId:account});
      }
      if (url === "https://oauth2.googleapis.com/revoke") {
        assert.equal(fields.get("token"),"long-secret");
        revokes++;
        return new Response("");
      }
      assert.equal(url,"https://oauth2.googleapis.com/token");
      if (fields.get("grant_type") === "refresh_token") {
        assert.equal(fields.get("refresh_token"),"long-secret");
        refreshes++;
        return Response.json({access_token:"refreshed",expires_in:3600});
      }
      assert.equal(fields.get("redirect_uri"),callback);
      assert.equal(require("node:crypto").createHash("sha256").update(fields.get("code_verifier")).digest("base64url"),challenge);
      return Response.json({refresh_token:"long-secret", access_token:"short-secret", expires_in:3600,scope: permissions});
    };
    const override = await app.request(origin+"/setup", {
      method:"POST", headers:{Authorization:"Bearer admin",Origin:origin,"Content-Type":"application/json"},
      body:JSON.stringify({clientId:"replacement.apps.googleusercontent.com",clientSecret:"mock-secret"})
    });
    assert.equal(override.status,409);
    const connect = async () => {
      const start = await request("/connect");
      assert.equal(start.headers.get("cache-control"),"no-store");
      const cookie = start.headers.get("set-cookie");
      assert.match(cookie,/HttpOnly/);
      assert.match(cookie,/Secure/);
      const url = new URL((await start.json()).url);
      assert.equal(url.origin,"https://accounts.google.com");
      assert.equal(url.searchParams.get("access_type"),"offline");
      permissions=url.searchParams.get("scope");
      challenge=url.searchParams.get("code_challenge");
      assert.equal(permissions.split(" ").length,2);
      const path = "/callback?code=code-secret&state=" + url.searchParams.get("state");
      const headers = { Authorization:"", Cookie:cookie.split(";")[0] };
      assert.match((await request(path)).headers.get("location"),/error/);
      assert.match((await request(path+"a",headers)).headers.get("location"),/error/);
      const finish=await request(path,headers);
      assert.equal(finish.headers.get("referrer-policy"),"no-referrer");
      assert.match((await request(path,headers)).headers.get("location"),/error/);
      return finish.headers.get("location");
    };
    assert.match(await connect(),/connected/);
    assert.deepEqual(calls,[["short-secret",30*86400000]]);
    const status = await (await request("/status")).json();
    assert.equal(status.connected,true);
    assert.equal(status.lastAccepted,4);
    assert.doesNotMatch(JSON.stringify(status),/secret|test-account/);
    assert.doesNotMatch(JSON.stringify(sqlite.query("SELECT * FROM google_health_connection").get()),/test-account|long-secret|short-secret/);
    account="someone-else";
    assert.match(await connect(),/error/);
    assert.match((await (await request("/status")).json()).error,/same Google account/);
    app = googleHealthRoutes(importer);
    assert.deepEqual(await (await request("/sync")).json(),{accepted:4});
    assert.equal(refreshes,1);
    assert.equal(calls[1][0],"refreshed");
    assert.ok(Math.abs(calls[1][1] - 2*86400000)<10000);
    assert.equal((await request("/disconnect")).status,204);
    assert.equal(revokes,1);
    assert.equal((await (await request("/status")).json()).connected,false);
    assert.equal((await request("/sync")).status,409);
    console.log("verified");
  `], { encoding: "utf8", env: { ...process.env, FORGE_DB_PATH: ":memory:", FORGE_TOKEN: "admin",
    GOOGLE_HEALTH_CLIENT_ID: "test-id", GOOGLE_HEALTH_CLIENT_SECRET: "test-secret",
    GOOGLE_HEALTH_REDIRECT_URI: "http://forge.example.org/api/v1/google-health/callback",
    GOOGLE_HEALTH_ENCRYPTION_KEY: "ab".repeat(32) } });
  expect(output).toContain("verified");
});
