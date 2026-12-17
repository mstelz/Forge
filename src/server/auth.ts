import type { Hono, MiddlewareHandler } from "hono";

/**
 * v1 auth: single shared bearer token via FORGE_TOKEN env var.
 * If unset, middleware no-ops (dev / trusted LAN).
 * See docs/decisions/0006-auth-deferred.md.
 */
export function auth<T extends Hono>(app: T): T {
  app.use("*", requireForgeToken);
  return app;
}

export const requireForgeToken: MiddlewareHandler = async (c, next) => {
  const token = process.env.FORGE_TOKEN;
  if (token && c.req.header("Authorization") !== `Bearer ${token}`) {
    return c.json({ error: "unauthorized" }, 401);
  }
  await next();
};
