import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { generateVAPIDKeys, sendNotification, type PushSubscription } from "web-push";
import { sqlite } from "../db/client";

// Never allow a subscription to turn this server into an arbitrary HTTP relay.
const providers = new Set(["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"]);
const request = z.object({
  subscription: z.object({
    endpoint: z.url().max(2048).refine(value => {
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return url.protocol === "https:" && !url.port && !url.username && !url.password &&
        providers.has(url.hostname) && url.pathname.length > 1;
    }),
    keys: z.object({ auth: z.string().regex(/^[\w-]{22}$/), p256dh: z.string().regex(/^[\w-]{87}$/) }),
  }),
  deadline: z.number().int().positive().nullable(),
  delay: z.number().int().min(0).max(86400000),
});

export function restPush() {
  // Device credentials and short-lived jobs are local to this installation.
  sqlite.exec(`CREATE TABLE IF NOT EXISTS rest_push_keys (id INTEGER PRIMARY KEY, public TEXT, private TEXT);
    CREATE TABLE IF NOT EXISTS rest_push_jobs (endpoint TEXT PRIMARY KEY, subscription TEXT, due INTEGER, deadline INTEGER)`);
  const readKeys = sqlite.query<{ public: string; private: string }, []>("SELECT * FROM rest_push_keys WHERE id=1");
  if (!readKeys.get()) {
    const keys = generateVAPIDKeys();
    sqlite.run("INSERT OR IGNORE INTO rest_push_keys VALUES (1,?,?)", [keys.publicKey, keys.privateKey]);
  }
  const keys = readKeys.get()!;
  const vapidDetails = {
    // Apple rejects reserved domains such as .invalid with 403 BadJwtToken.
    subject: process.env.FORGE_VAPID_SUBJECT || "https://example.com",
    publicKey: keys.public, privateKey: keys.private,
  };
  const due = sqlite.query<{ subscription: string; deadline: number; due: number }, [number]>(
    "DELETE FROM rest_push_jobs WHERE due <= ? RETURNING subscription, deadline, due"
  );
  // Wake only for the next job. Re-arm from SQLite after a server restart.
  const next = sqlite.query<{ due: number }, []>("SELECT due FROM rest_push_jobs ORDER BY due LIMIT 1");
  let wake: ReturnType<typeof setTimeout> | undefined;
  function arm() {
    clearTimeout(wake);
    const job = next.get();
    if (job) wake = setTimeout(deliver, Math.max(0, job.due - Date.now()));
  }
  function deliver() {
    const now = Date.now();
    for (const job of due.all(now)) {
      if (now - job.due > 30000) continue;
      const sub: PushSubscription = JSON.parse(job.subscription);
      void sendNotification(sub, JSON.stringify({ deadline: job.deadline }), {
        vapidDetails, TTL: 30, urgency: "high", timeout: 8000,
      }).catch(error => console.warn("Rest push failed", error.statusCode ?? "delivery error"));
    }
    arm();
  }
  arm();

  const route = new Hono();
  route.get("/", c => c.json({ publicKey: keys.public }));
  route.post("/", bodyLimit({ maxSize: 4096 }), async c => {
    if (!c.req.header("content-type")?.startsWith("application/json")) return c.body(null, 415);
    const input = request.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.body(null, 400);
    const { subscription, deadline, delay } = input.data;
    const endpoint = subscription.endpoint;
    sqlite.run("DELETE FROM rest_push_jobs WHERE endpoint=?", [endpoint]);
    if (deadline) {
      if (sqlite.query<{ n: number }, []>("SELECT count(*) n FROM rest_push_jobs").get()!.n >= 64) return c.body(null, 429);
      sqlite.run("INSERT INTO rest_push_jobs VALUES (?,?,?,?)",
        [endpoint, JSON.stringify(subscription), Date.now() + delay, deadline]);
    }
    arm();
    return c.body(null, 204);
  });
  return route;
}
