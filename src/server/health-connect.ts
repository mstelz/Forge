import { bodyLimit } from "hono/body-limit";
import { HealthConnectBatchSchema } from "../shared/health-connect";
import { healthImporter } from "./health-import";
import { sqlite } from "../db/client";
import { devicePairing } from "./device-pairing";

type Summary = {
  id: string;
  kind: "run" | "strength";
  startedAt: number;
  endedAt: number;
  durationSec: number;
  distanceM: number | null;
  version: number;
};

export function healthConnectRoutes() {
  const { route, credential, management } = devicePairing("health_device", "health2:");
  const importRecords = healthImporter();
  // A server-assigned sequence survives equal timestamps and delayed offline writes.
  // Keep just the latest revision of each session, never a second copy of health data.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS health_revisions (
      version INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT UNIQUE NOT NULL REFERENCES sessions(id) ON DELETE CASCADE
    );
    CREATE TRIGGER IF NOT EXISTS health_finished AFTER INSERT ON sessions
    WHEN NEW.status = 'finished' BEGIN
      INSERT INTO health_revisions(session_id) VALUES(NEW.id);
    END;
    CREATE TRIGGER IF NOT EXISTS health_edited AFTER UPDATE OF status, started_at, ended_at, archived_at ON sessions
    WHEN NEW.status = 'finished' AND (NEW.status IS NOT OLD.status OR NEW.started_at IS NOT OLD.started_at
      OR NEW.ended_at IS NOT OLD.ended_at OR NEW.archived_at IS NOT OLD.archived_at) BEGIN
      DELETE FROM health_revisions WHERE session_id = NEW.id;
      INSERT INTO health_revisions(session_id) VALUES(NEW.id);
    END;
    CREATE TRIGGER IF NOT EXISTS health_late_log AFTER INSERT ON session_set_logs
    WHEN EXISTS(SELECT 1 FROM sessions WHERE id = NEW.session_id AND status = 'finished') BEGIN
      DELETE FROM health_revisions WHERE session_id = NEW.session_id;
      INSERT INTO health_revisions(session_id) VALUES(NEW.session_id);
    END;
    INSERT INTO health_revisions(session_id)
      SELECT id FROM sessions WHERE status = 'finished'
      AND NOT EXISTS(SELECT 1 FROM health_revisions WHERE session_id = sessions.id);
  `);

  const summaries = sqlite.query<Summary, [number]>(`
    SELECT s.id, h.version, s.started_at AS startedAt, s.ended_at AS endedAt,
      CASE WHEN r.session_id IS NULL THEN 'strength' ELSE 'run' END AS kind,
      COALESCE(json_extract(r.recording, '$.durationSec'), MAX(1, (s.ended_at - s.started_at) / 1000)) AS durationSec,
      json_extract(r.recording, '$.distanceM') AS distanceM
    FROM health_revisions h JOIN sessions s ON s.id = h.session_id
    LEFT JOIN run_recordings r ON r.session_id = s.id
    WHERE h.version > ? AND s.status = 'finished' AND s.archived_at IS NULL
      AND NOT EXISTS(SELECT 1 FROM health_imports WHERE id = s.id)
      AND s.ended_at > s.started_at AND s.started_at >= 0
      AND (r.session_id IS NULL OR (
        json_extract(r.recording, '$.distanceM') BETWEEN 0 AND 1000000 AND
        json_extract(r.recording, '$.durationSec') BETWEEN 1 AND (s.ended_at - s.started_at) / 1000 + 1
      ))
      AND (r.session_id IS NOT NULL OR EXISTS (
        SELECT 1 FROM session_set_logs l WHERE l.session_id = s.id
        AND l.status IN ('logged','extra') AND l.reps > 0
      ))
    ORDER BY h.version LIMIT 51
  `);
  route.get("/workouts", c => {
    if (!credential(c.req.header("Authorization"))) return c.body(null, 401);
    const after = Number(c.req.query("after") ?? 0);
    if (!Number.isSafeInteger(after) || after < 0) return c.body(null, 400);
    const rows = summaries.all(after);
    const workouts = rows.slice(0, 50);
    return c.json({ workouts, next: workouts.at(-1)?.version ?? after, more: rows.length > 50 });
  });
  route.post("/import", bodyLimit({ maxSize: 256 * 1024 }), async c => {
    const access = credential(c.req.header("Authorization"));
    if (!access) return c.body(null, 401);
    if (access !== "current") return c.body(null, 403);
    if (!c.req.header("content-type")?.startsWith("application/json")) return c.body(null, 415);
    const input = HealthConnectBatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.body(null, 400);
    return c.json({ accepted: importRecords(input.data.records) });
  });
  return route.route("/", management);
}
