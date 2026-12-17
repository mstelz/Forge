import { createHash } from "node:crypto";
import { z } from "zod";
import { sqlite } from "../db/client";
import { HealthConnectRecordSchema, type HealthConnectRecord } from "../shared/health-connect";
import { healthImporter } from "./health-import";

const kinds = {
  run: ["RUNNING", "TREADMILL", "TRAIL_RUN", "INCLINE_RUN"],
  walk: ["WALKING", "TREADMILL_WALK", "INCLINE_WALK", "POWER_WALKING", "NORDIC_WALKING"],
  cycle: ["BIKING", "OUTDOOR_BIKE", "STATIONARY_BIKE", "MOUNTAIN_BIKE", "ELECTRIC_BIKE"],
  strength: ["STRENGTH_TRAINING", "WEIGHTLIFTING", "WEIGHTS", "WEIGHT_MACHINES", "FREE_WEIGHTS", "FUNCTIONAL_STRENGTH_TRAINING"],
};

const pointSchema = z.object({
  name: z.string().optional(),
  dataSource: z.object({
    platform: z.string().optional(),
    application: z.object({ packageName: z.string().optional() }).optional(),
  }).optional(),
  exercise: z.object({
    interval: z.object({ startTime: z.string(), endTime: z.string() }),
    exerciseType: z.string(),
    updateTime: z.string().optional(),
    metricsSummary: z.object({
      distanceMillimeters: z.number().optional(),
      averageHeartRateBeatsPerMinute: z.coerce.number().optional(),
    }).optional(),
  }).optional(),
  weight: z.object({
    sampleTime: z.object({ physicalTime: z.string(), utcOffset: z.string().optional() }),
    weightGrams: z.number(),
  }).optional(),
});
const pageSchema = z.object({
  dataPoints: z.array(pointSchema).default([]),
  nextPageToken: z.string().optional(),
});

function record(point: z.infer<typeof pointSchema>, until: number): HealthConnectRecord | undefined {
  const { dataSource, exercise, weight } = point;
  const source = dataSource?.application?.packageName || "com.google.health";
  const start = exercise?.interval.startTime ?? weight?.sampleTime.physicalTime;
  if (!start) return;
  const startedAt = Date.parse(start);
  const endedAt = exercise ? Date.parse(exercise.interval.endTime) : startedAt;
  if (endedAt > until) return;
  // Resource names may include Google account IDs. Keep only a digest.
  // Unnamed samples use their original physical timestamp as a stable key.
  const identity = point.name || [exercise ? "exercise" : "weight", start].join("/");
  const externalId = "google:" + createHash("sha256").update(identity).digest("hex");
  const base = { source, externalId, startedAt, endedAt };
  if (weight) {
    const offset = weight.sampleTime.utcOffset?.match(/^(-?\d+)s$/)?.[1];
    const date = offset && Math.abs(Number(offset)) <= 86400 && Number.isFinite(startedAt)
      ? new Date(startedAt + Number(offset) * 1000).toISOString().slice(0, 10) : undefined;
    return HealthConnectRecordSchema.safeParse({
      ...base, kind: "weight", date, modifiedAt: until, weightKg: weight.weightGrams / 1000,
    }).data;
  }
  if (!exercise) return;
  const kind = Object.entries(kinds).find(([, values]) => values.includes(exercise.exerciseType))?.[0];
  if (!kind) return;
  // Health Connect redacts unpublished Android package names. A matching
  // native Forge workout must not loop back through Google's cloud.
  if (dataSource?.platform === "HEALTH_CONNECT" && !dataSource.application?.packageName &&
      sqlite.query(`
        SELECT 1 FROM sessions s LEFT JOIN health_imports h ON h.id = s.id
        WHERE s.started_at = ? AND s.ended_at = ? AND h.external_id IS NOT ? LIMIT 1
      `).get(startedAt, endedAt, externalId)) return;
  const metrics = exercise.metricsSummary;
  return HealthConnectRecordSchema.safeParse({
    ...base, kind, modifiedAt: exercise.updateTime ? Date.parse(exercise.updateTime) : endedAt,
    distanceM: metrics?.distanceMillimeters == null ? null : metrics.distanceMillimeters / 1000,
    avgHeartRate: metrics?.averageHeartRateBeatsPerMinute || null,
  }).data;
}

function filter(type: "exercise" | "weight", since: number, until: number) {
  // Google only allows civil-time filters for exercise. Pad both ends to
  // cover all UTC offsets, then enforce the requested physical range locally.
  const exercise = type === "exercise";
  const field = exercise ? "exercise.interval.civil_start_time" : "weight.sample_time.physical_time";
  const lower = exercise ? new Date(since - 86400000).toISOString().slice(0, 10) : new Date(since).toISOString();
  const upper = exercise ? new Date(until + 2 * 86400000).toISOString().slice(0, 10) : new Date(until).toISOString();
  return `${field} >= "${lower}" AND ${field} < "${upper}"`;
}

export async function syncGoogleHealth(accessToken: string, sinceMs: number, untilMs: number, signal?: AbortSignal) {
  const save = healthImporter("google");
  let accepted = 0;
  for (const type of ["exercise", "weight"] as const) {
    const url = new URL(`https://health.googleapis.com/v4/users/me/dataTypes/${type}/dataPoints`);
    url.searchParams.set("filter", filter(type, sinceMs, untilMs));
    url.searchParams.set("dataSourceFamily", "users/me/dataSourceFamilies/all-sources");
    url.searchParams.set("pageSize", type === "exercise" ? "25" : "100");
    const tokens = new Set<string>();
    while (true) {
      signal?.throwIfAborted();
      const timeout = AbortSignal.timeout(30000);
      const response = await fetch(url, {
        headers: { Authorization: "Bearer " + accessToken },
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!response.ok) throw new Error("Google Health request failed (" + response.status + ")");
      const parsed = pageSchema.safeParse(await response.json());
      if (!parsed.success) throw new Error("Unexpected Google Health response");
      signal?.throwIfAborted();
      const { dataPoints, nextPageToken } = parsed.data;
      const batch: HealthConnectRecord[] = [];
      for (const point of dataPoints) {
        if (!point[type]) throw new Error("Unexpected Google Health data type");
        const row = record(point, untilMs);
        if (row && row.startedAt >= sinceMs && row.startedAt < untilMs) batch.push(row);
      }
      accepted += save(batch);
      if (!nextPageToken) break;
      if (tokens.has(nextPageToken)) throw new Error("Repeated Google Health page token");
      tokens.add(nextPageToken);
      url.searchParams.set("pageToken", nextPageToken);
    }
  }
  return accepted;
}
