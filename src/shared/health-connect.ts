import { z } from "zod";

const timestamp = z.int().nonnegative().max(253402300799999);
const source = z.string().max(255).regex(/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)*$/)
  .refine(name => !["app.forge.phone", "app.forge.wear"].includes(name.toLowerCase()));
const activity = z.object({
  source,
  kind: z.enum(["run", "walk", "cycle", "strength"]),
  distanceM: z.number().nonnegative().max(1_000_000).nullable(),
  avgHeartRate: z.number().positive().max(300).nullable(),
});

export const HealthConnectSummarySchema = activity.extend({ provider: z.literal("google").optional(), durationSec: z.int().positive() });
export type HealthConnectSummary = z.infer<typeof HealthConnectSummarySchema>;

const identity = z.object({
  source,
  externalId: z.string().trim().min(1).max(255),
  modifiedAt: timestamp,
  startedAt: timestamp,
  endedAt: timestamp,
});

export const HealthConnectRecordSchema = z.discriminatedUnion("kind", [
  identity.extend({
    ...activity.shape,
    weightKg: z.null().optional(),
  }),
  identity.extend({
    kind: z.literal("weight"),
    weightKg: z.number().positive().max(1000),
    date: z.iso.date().optional(),
    distanceM: z.null().optional(),
    avgHeartRate: z.null().optional(),
  }),
]).refine(r => r.kind === "weight" ? r.startedAt === r.endedAt : r.startedAt < r.endedAt);

export type HealthConnectRecord = z.infer<typeof HealthConnectRecordSchema>;
export const HealthConnectBatchSchema = z.object({ records: z.array(HealthConnectRecordSchema).max(100) });
