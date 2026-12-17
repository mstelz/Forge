import { z } from "zod";

const timestamp = z.int().nonnegative().max(8_640_000_000_000_000);
const distance = z.number().nonnegative().max(10_000_000);

export const RunRecordingSchema = z.object({
  id: z.guid(),
  startedAt: timestamp,
  endedAt: timestamp,
  durationSec: z.int().positive(),
  distanceM: distance,
  avgHeartRate: z.number().positive().max(300).nullable(),
  points: z.array(z.object({
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
    at: timestamp,
  })).max(10000),
  intervals: z.array(z.object({
    kind: z.enum(["run", "walk"]),
    durationSec: z.int().positive(),
    distanceM: distance,
  })).max(1000),
}).refine(run => run.endedAt >= run.startedAt &&
  run.durationSec <= (run.endedAt - run.startedAt) / 1000 + 1 &&
  run.points.every((p, i) => p.at >= (run.points[i - 1]?.at ?? run.startedAt) && p.at <= run.endedAt),
  "Invalid run chronology");

export type RunRecording = z.infer<typeof RunRecordingSchema>;
