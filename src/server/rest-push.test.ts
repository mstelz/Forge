import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

it("replaces and cancels alarms and sends one encrypted push to a supported provider", () => {
  const output = execFileSync("bun", ["-e", `
    import assert from "node:assert/strict";
    import https from "node:https";
    import { EventEmitter } from "node:events";
    import { generateVAPIDKeys } from "web-push";
    import { restPush } from "./src/server/rest-push";
    import { sqlite } from "./src/db/client";
    const sent = [];
    https.request = (options, callback) => {
      const req = new EventEmitter();
      req.write = body => sent.push({options, body});
      req.end = () => {
        const res = Object.assign(new EventEmitter(), { statusCode: 201 });
        callback(res);
        res.emit("end");
      };
      return req;
    };
    const route = restPush();
    const post = async (deadline, delay, endpoint = "https://fcm.googleapis.com/fcm/send/test") => {
      const subscription = {endpoint, keys: {p256dh: generateVAPIDKeys().publicKey, auth: "a".repeat(22)}};
      return (await route.request("/", {method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({subscription, deadline, delay})})).status;
    };
    const jobs = () => sqlite.query("SELECT deadline FROM rest_push_jobs").all();
    assert.equal(await post(1, 0, "https://example.org/send"), 400);
    assert.equal(await post(1, 5000), 204);
    assert.equal(await post(2, 6000), 204);
    assert.deepEqual(jobs(), [{deadline:2}]);
    assert.equal(await post(null, 0), 204);
    assert.deepEqual(jobs(), []);
    assert.equal(await post(3, 0), 204);
    await Bun.sleep(1100);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].options.hostname, "fcm.googleapis.com");
    assert.equal(sent[0].options.headers["Content-Encoding"], "aes128gcm");
    assert.ok(sent[0].body.length > 80);
    // Apple answers 403 BadJwtToken when the contact uses a reserved .invalid domain.
    const jwt = sent[0].options.headers.Authorization.match(/t=([^,]+)/)[1];
    const { sub } = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString());
    assert.match(sub, /^(https:|mailto:)/);
    assert.doesNotMatch(sub, /\\.invalid$/);
    assert.deepEqual(jobs(), []);
    console.log("sent");
  `], { encoding: "utf8", env: { ...process.env, FORGE_DB_PATH: ":memory:", FORGE_VAPID_SUBJECT: "" } });
  expect(output).toContain("sent");
});
