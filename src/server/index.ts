import { syncGoogleHealth } from "./google-health-import";
import { googleHealthRoutes } from "./google-health";
import { healthConnectRoutes } from "./health-connect";
import { wearRoutes } from "./wear";
import { restPush } from "./rest-push";
import { Hono } from "hono";
import { logger } from "hono/logger";
import { serveStatic } from "hono/bun";
import { migrateForge } from "../db/migrations";
import { api } from "./routes/api";
import { auth } from "./auth";

const PORT = Number(process.env.PORT ?? 8080);
const CLIENT_DIR = process.env.FORGE_CLIENT_DIR ?? "./dist/client";

migrateForge();

const app = new Hono();

// Keep OAuth authorization codes and state out of request logs.
app.route("/api/v1/google-health", googleHealthRoutes(syncGoogleHealth));
app.use("*", logger());
app.route("/api/v1/wear", wearRoutes());
app.route("/api/v1/health-connect", healthConnectRoutes());
app.route("/api/v1/rest-push", auth(new Hono()).route("/", restPush()));
app.route("/api/v1", auth(api));

// Serve built SPA in production. In dev, Vite owns the client at :5173.
if (process.env.NODE_ENV === "production") {
  // Explicit favicon route ensures correct Content-Type regardless of proxy config.
  app.get("/favicon.svg", (c) => {
    const file = Bun.file(`${CLIENT_DIR}/favicon.svg`);
    return new Response(file, { headers: { "Content-Type": "image/svg+xml" } });
  });

  app.use("/*", serveStatic({ root: CLIENT_DIR }));
  app.get("*", (c) => {
    const file = Bun.file(`${CLIENT_DIR}/index.html`);
    return new Response(file, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  });
}

export default {
  port: PORT,
  hostname: "0.0.0.0",
  fetch: app.fetch,
};

console.log(`Forge server listening on :${PORT}`);
