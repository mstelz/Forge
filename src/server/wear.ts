import { Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { sqlite } from "../db/client";
import { applyWorkout, logInput, restInput, runningDeadline, workout } from "./wear-workout";
import { RunRecordingSchema } from "../shared/run";
import { saveRun } from "./wear-run";
import { devicePairing } from "./device-pairing";

export function wearRoutes() {
  const { route, credential, management } = devicePairing("wear_device", "v3:");
  // Existing timer-only credentials retain their original scope until re-paired.
  const device = new Hono();
  const authorize = (scope: "timer" | "workout" | "runs"): MiddlewareHandler => async (c, next) => {
    const access = credential(c.req.header("Authorization"));
    if (!access || (access === "timer" && scope !== "timer") || (access === "workout" && scope === "runs")) {
      return c.body(null, 401);
    }
    await next();
  };

  device.post("/runs", authorize("runs"), bodyLimit({ maxSize: 2 * 1024 * 1024 }), async c => {
    if (!c.req.header("content-type")?.startsWith("application/json")) return c.body(null, 415);
    const input = RunRecordingSchema.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.body(null, 400);
    const status = saveRun.immediate(input.data);
    return status === 409 ? c.body(null, 409) : c.json({ id: input.data.id }, status);
  });

  device.get("/workout", authorize("workout"), c => c.json(workout()));
  for (const [path, schema] of [["/log", logInput], ["/rest", restInput]] as const) {
    device.post(path, authorize("workout"), bodyLimit({ maxSize: 1024 }), async c => {
      if (!c.req.header("content-type")?.startsWith("application/json")) return c.body(null, 415);
      const input = schema.safeParse(await c.req.json().catch(() => null));
      if (!input.success) return c.body(null, 400);
      const result = applyWorkout.immediate(input.data);
      return result ? c.json(result) : c.body(null, 409);
    });
  }

  device.get("/timer", authorize("timer"), c => {
    const session = sqlite.query<{ rest_timer: string | null }, []>(`
      SELECT rest_timer FROM sessions WHERE status = 'in_progress' AND archived_at IS NULL
      ORDER BY started_at DESC LIMIT 1
    `).get();
    return c.json({ deadline: runningDeadline(session?.rest_timer ?? null) });
  });

  return route.route("/", device).route("/", management);
}
