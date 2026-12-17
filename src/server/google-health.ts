import { readFileSync, writeFileSync } from "node:fs";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { callbackSuggestion } from "../shared/google-health";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { sqlite } from "../db/client";
import { requireForgeToken } from "./auth";

const scopes = ["activity_and_fitness", "health_metrics_and_measurements"]
  .map(name => "https://www.googleapis.com/auth/googlehealth." + name + ".readonly");
const callback = "/api/v1/google-health/callback";
const cookie = "forge_google_oauth";
const day = 86_400_000;
const interval = 15 * 60_000;
type Credentials = { refresh: string; account: string };
type Connection = { secret: string; lastSyncAt: number | null; lastAccepted: number | null; error: string | null };

const clientSchema = z.object({
  clientId: z.string().trim().max(512).regex(/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/),
  clientSecret: z.string().trim().min(1).max(1024).regex(/^[!-~]+$/),
});
type SavedClient = { client_id: string; client_secret: string; redirect_uri: string; origin: string };

function localKey(create: boolean) {
  const path = (process.env.FORGE_DB_PATH ?? "./data/forge.db") + ".google-health.key";
  if (create) {
    try {
      writeFileSync(path, randomBytes(32), { flag: "wx", mode: 0o600 });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
  const key = readFileSync(path);
  if (key.length !== 32) throw new Error("Invalid Google Health key");
  return key;
}

function configuration() {
  const { GOOGLE_HEALTH_CLIENT_ID: client_id, GOOGLE_HEALTH_CLIENT_SECRET: client_secret,
    GOOGLE_HEALTH_REDIRECT_URI: redirect_uri, GOOGLE_HEALTH_ENCRYPTION_KEY: hex } = process.env;
  if (!client_id || !client_secret || !redirect_uri || !hex || !/^[0-9a-f]{64}$/i.test(hex)) return;
  if (!URL.canParse(redirect_uri)) return;
  const uri = new URL(redirect_uri);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(uri.hostname);
  if (uri.protocol !== "https:" && !(loopback && uri.protocol === "http:")) return;
  if (redirect_uri !== uri.origin + callback) return;
  return { client_id, client_secret, redirect_uri, origin: uri.origin, key: Buffer.from(hex, "hex") };
}

// Only the long-lived credential is persisted. Keep the key outside SQLite and Forge backups.
function seal(credentials: Credentials | SavedClient, key: Buffer) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const body = Buffer.concat([cipher.update(JSON.stringify(credentials)), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64");
}

function unseal<T = Credentials>(secret: string, key: Buffer): T {
  const bytes = Buffer.from(secret, "base64");
  const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
}

class HealthError extends Error {}
const message = (err: unknown) => err instanceof HealthError ? err.message : "Google Health couldn't sync. Try again later.";
const digest = (value: string) => createHash("sha256").update(value).digest("base64url");

export function googleHealthRoutes(importHealth: (token: string, since: number, until: number, signal: AbortSignal) => Promise<number>) {
  const route = new Hono();
  const environment = configuration();
  let config = environment;
  sqlite.exec(`CREATE TABLE IF NOT EXISTS google_health_client (
    id INTEGER PRIMARY KEY CHECK (id = 1), secret TEXT NOT NULL
  )`);
  sqlite.exec(`CREATE TABLE IF NOT EXISTS google_health_connection (
    id INTEGER PRIMARY KEY CHECK (id = 1), secret TEXT NOT NULL,
    lastSyncAt INTEGER, lastAccepted INTEGER, error TEXT
  )`);
  const connection = () => sqlite.query<Connection, []>("SELECT * FROM google_health_connection").get();
  let pending: { state: string; challenge: string; expires: number } | undefined;
  let running: AbortController | undefined;
  let access: { token: string; expires: number } | undefined;
  let linkError: string | null = null;
  let generation = 0;
  const saved = sqlite.query<{secret:string}, []>("SELECT secret FROM google_health_client WHERE id=1").get();
  if (!environment && saved) {
    try {
      const key = localKey(false);
      config = { ...unseal<SavedClient>(saved.secret, key), key };
    } catch {
      linkError = "Can't read the saved Google Health settings. Restore the key file or disconnect and enter the credentials again.";
    }
  }

  async function grant(fields: Record<string, string>) {
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
      body: new URLSearchParams({ client_id: config!.client_id, client_secret: config!.client_secret, ...fields }),
    });
    const result = await response.json() as {
      access_token?: string; expires_in?: number; refresh_token?: string; scope?: string; error?: string;
    };
    if (result.error === "invalid_grant") throw new HealthError("Google access expired. Reconnect Google Health.");
    if (!response.ok || !result.access_token) throw new Error();
    if (fields.grant_type === "authorization_code" && !scopes.every(scope => result.scope?.split(" ").includes(scope))) {
      throw new HealthError("Grant both activity and health measurements permissions to connect.");
    }
    return { token: result.access_token, expires: Date.now() + (result.expires_in ?? 0) * 1000,
      refresh: result.refresh_token };
  }

  async function sync() {
    if (!config) throw new HealthError("Google Health is not configured.");
    if (running) throw new HealthError("A Google Health sync is already running.");
    const row = connection();
    if (!row) throw new HealthError("Connect Google Health first.");
    const controller = running = new AbortController();
    const { signal } = controller;
    try {
      if (!access || access.expires < Date.now() + 60_000) {
        const credentials = unseal(row.secret, config.key);
        const result = await grant({ grant_type: "refresh_token", refresh_token: credentials.refresh });
        signal.throwIfAborted();
        if (result.refresh) {
          sqlite.run("UPDATE google_health_connection SET secret=?", [seal({ ...credentials, refresh: result.refresh }, config.key)]);
        }
        access = { token: result.token, expires: result.expires };
      }
      const now = Date.now();
      const since = row.lastSyncAt ? Math.min(row.lastSyncAt, now) - 2 * day : now - 30 * day;
      const accepted = await importHealth(access.token, since, now, signal);
      signal.throwIfAborted();
      sqlite.run("UPDATE google_health_connection SET lastSyncAt=?,lastAccepted=?,error=NULL", [now, accepted]);
      return accepted;
    } catch (error) {
      if (!signal.aborted) {
        access = undefined;
        sqlite.run("UPDATE google_health_connection SET error=?", [message(error)]);
      }
      throw error;
    } finally {
      if (running === controller) running = undefined;
    }
  }

  function check() {
    const row = connection();
    if (row && !running && (!row.lastSyncAt || Date.now() - row.lastSyncAt >= interval)) {
      void sync().catch(() => { /* Failure visible via status. */ });
    }
  }
  let scheduled = false;
  function startScheduler() {
    if (scheduled) return;
    scheduled = true;
    setInterval(check, interval).unref();
    check();
  }
  if (config) startScheduler();

  route.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    await next();
  });

  // Google's redirect cannot carry the Forge bearer. Require the initiating browser
  // and a single-use challenge before exchanging the authorization code.
  route.get("/callback", async c => {
    const fail = () => c.redirect("/settings?googleHealth=error");
    const verifier = getCookie(c, cookie);
    if (!config || !pending || !verifier || digest(verifier) !== pending.challenge ||
        pending.state !== c.req.query("state") || pending.expires <= Date.now()) return fail();
    pending = undefined;
    deleteCookie(c, cookie, { path: callback });
    const current = generation;
    try {
      const code = c.req.query("code");
      if (!code) throw new HealthError("Google authorization was cancelled.");
      const result = await grant({ grant_type: "authorization_code", code, code_verifier: verifier,
        redirect_uri: config.redirect_uri });
      if (!result.refresh) throw new HealthError("Google did not grant offline access. Connect again.");
      const response = await fetch("https://health.googleapis.com/v4/users/me/identity", {
        headers: { Authorization: "Bearer " + result.token }, redirect: "error", signal: AbortSignal.timeout(15000),
      });
      if (response.status === 400) throw new HealthError("Set up Google Health with this account before connecting.");
      if (!response.ok) throw new Error();
      const { healthUserId } = await response.json() as { healthUserId?: string };
      if (typeof healthUserId !== "string" || !healthUserId || generation !== current) return fail();
      const previous = connection();
      if (previous && unseal(previous.secret, config.key).account !== healthUserId) {
        throw new HealthError("Reconnect the same Google account to avoid mixing health histories.");
      }
      const secret = seal({ refresh: result.refresh, account: healthUserId }, config.key);
      sqlite.run(`INSERT INTO google_health_connection(id,secret) VALUES(1,?)
        ON CONFLICT(id) DO UPDATE SET secret=excluded.secret,error=NULL`, [secret]);
      generation++;
      running?.abort();
      running = undefined;
      linkError = null;
      access = { token: result.token, expires: result.expires };
      void sync().catch(() => { /* Failure visible via status. */ });
      return c.redirect("/settings?googleHealth=connected");
    } catch (err) {
      if (generation === current) linkError = message(err);
      return fail();
    }
  });

  route.use("*", requireForgeToken);
  route.get("/status", c => {
    const row = connection();
    return c.json({ configured: !!config, managedByEnv: !!environment, redirectUri: config?.redirect_uri ?? null, connected: !!row,
      lastSyncAt: row?.lastSyncAt ?? null, lastAccepted: row?.lastAccepted ?? null, error: linkError ?? row?.error ?? null });
  });
  route.use("*", async (c, next) => {
    if (!/^application\/json(?:;|$)/i.test(c.req.header("Content-Type") ?? "")) return c.json({ error: "Expected JSON." }, 415);

    await next();
  });
  route.post("/setup", bodyLimit({ maxSize: 4096 }), async (c, next) => {
    const origin = c.req.header("Origin") ?? "";
    const uri = URL.canParse(origin) ? new URL(origin) : null;
    const site = c.req.header("Sec-Fetch-Site");
    if (!uri || uri.origin !== origin || (site && site !== "same-origin")) {
      return c.json({ error: "Open Forge at the registered address." }, 403);
    }
    const redirect_uri = callbackSuggestion(origin);
    if (!redirect_uri) return c.json({ error: "Use an HTTPS domain or localhost." }, 400);
    const input = clientSchema.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: "Enter a valid Google web client ID and client secret." }, 400);
    if (environment || connection()) return c.json({ error: "This connection is already configured." }, 409);
    try {
      const key = localKey(true);
      const client = { client_id: input.data.clientId, client_secret: input.data.clientSecret, origin, redirect_uri };
      sqlite.run("INSERT OR REPLACE INTO google_health_client(id,secret) VALUES(1,?)", [seal(client, key)]);
      config = { ...client, key };
      startScheduler();
    } catch {
      return c.json({ error: "Couldn't save Google Health settings. Check write access to the Forge data directory." }, 500);
    }
    await next();
  });
  route.use("*", async (c, next) => {
    if (!config && !c.req.path.endsWith("/disconnect")) return c.json({ error: "Google Health is not configured." }, 503);
    await next();
  });
  route.on("POST", ["/setup", "/connect"], c => {
    if (c.req.header("Origin") !== config!.origin) return c.json({ error: "Open Forge at the registered redirect origin." }, 403);
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(32).toString("base64url");
    pending = { state, challenge: digest(verifier), expires: Date.now() + 600000 };
    generation++;
    linkError = null;
    setCookie(c, cookie, verifier, { httpOnly: true, sameSite: "Lax", secure: config!.origin.startsWith("https:"),
      path: callback, maxAge: 600 });
    const params = new URLSearchParams({ client_id: config!.client_id, redirect_uri: config!.redirect_uri,
      response_type: "code", access_type: "offline", prompt: "consent", scope: scopes.join(" "), state,
      code_challenge_method: "S256", code_challenge: pending.challenge });
    return c.json({ url: "https://accounts.google.com/o/oauth2/v2/auth?" + params });
  });
  route.post("/sync", async c => {
    try {
      return c.json({ accepted: await sync() });
    } catch (err) {
      return c.json({ error: message(err) }, err instanceof HealthError ? 409 : 502);
    }
  });
  route.post("/disconnect", async c => {
    const row = connection();
    generation++;
    pending = undefined;
    running?.abort();
    running = undefined;
    access = undefined;
    linkError = null;
    sqlite.run("DELETE FROM google_health_connection");
    if (row) {
      try {
        const { refresh } = unseal(row.secret, config!.key);
        const response = await fetch("https://oauth2.googleapis.com/revoke", {
          method: "POST", body: new URLSearchParams({ token: refresh }), signal: AbortSignal.timeout(10000), redirect: "error",
        });
        if (!response.ok) throw new Error();
      } catch {
        return c.json({ error: "Disconnected locally. Remove Forge access in your Google Account as well." }, 502);
      }
    }
    return c.body(null, 204);
  });
  return route;
}
