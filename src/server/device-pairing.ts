import { createHash, randomBytes, randomInt } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { sqlite } from "../db/client";
import { auth } from "./auth";

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function devicePairing(table: "wear_device" | "health_device", prefix: string) {
  // Installation-local credentials, excluded from workout exports and sync.
  sqlite.exec(`CREATE TABLE IF NOT EXISTS ${table} (
    id INTEGER PRIMARY KEY CHECK (id = 1), token_hash TEXT,
    code_hash TEXT, expires_at INTEGER, attempts INTEGER
  )`);

  const route = new Hono();
  route.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });

  // Charge each guess before comparing. Only successful pairing replaces the old device.
  const redeem = sqlite.transaction((code: string) => {
    const pending = sqlite.query<{ code_hash: string }, [number]>(`
      UPDATE ${table} SET attempts = attempts - 1
      WHERE attempts > 0 AND expires_at > ? RETURNING code_hash
    `).get(Date.now());
    if (!pending || pending.code_hash !== digest(code)) return null;
    const token = randomBytes(32).toString("hex");
    sqlite.run(`UPDATE ${table} SET token_hash = ?, code_hash = NULL, expires_at = NULL, attempts = 0`,
      [prefix + digest(token)]);
    return token;
  });

  route.post("/pair", bodyLimit({ maxSize: 1024 }), async c => {
    if (!c.req.header("content-type")?.startsWith("application/json")) return c.body(null, 415);
    const input = await c.req.json().catch(() => null);
    if (typeof input?.code !== "string" || !/^[0-9]{6}$/.test(input.code)) return c.body(null, 400);
    const token = redeem(input.code);
    return token ? c.json({ token }) : c.body(null, 401);
  });

  const management = auth(new Hono());
  management.post("/code", c => {
    const code = randomInt(1_000_000).toString().padStart(6, "0");
    sqlite.run(`INSERT INTO ${table}(id, code_hash, expires_at, attempts) VALUES (1, ?, ?, 5)
      ON CONFLICT(id) DO UPDATE SET code_hash = excluded.code_hash,
      expires_at = excluded.expires_at, attempts = excluded.attempts`,
      [digest(code), Date.now() + 5 * 60_000]);
    return c.json({ code });
  });
  management.delete("/device", c => {
    sqlite.run(`DELETE FROM ${table}`);
    return c.body(null, 204);
  });

  function credential(header: string | undefined) {
    const token = /^Bearer ([a-f0-9]{64})$/.exec(header ?? "")?.[1];
    if (!token) return null;
    const hash = digest(token);
    const stored = sqlite.query<{token_hash: string}, []>(`SELECT token_hash FROM ${table}`).get()?.token_hash;
    if (stored === prefix + hash) return "current";
    if (table === "health_device" && stored === "health:" + hash) return "export";
    if (table === "wear_device") {
      if (stored === "v2:" + hash) return "workout";
      if (stored === hash) return "timer";
    }
    return null;
  }
  return { route, credential, management };
}
