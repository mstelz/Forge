import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, sqlite } from "../db/client";
import { exercises, runRecordings, sessions, sessionSetLogs } from "../db/schema";
import type { RunRecording } from "../shared/run";

// Use the same exercise identity as the web app's Outdoor Run seed.
const exerciseId = "ef4f3ea8-ad78-43ba-b90c-40b18450a95e";

export const saveRun = sqlite.transaction((run: RunRecording) => {
  const recording = JSON.stringify(run);
  const prior = db.select().from(runRecordings).where(eq(runRecordings.sessionId, run.id)).get();
  if (prior) return prior.recording === recording ? 200 : 409;
  if (db.select({ id: sessions.id }).from(sessions).where(eq(sessions.id, run.id)).get()) return 409;

  const now = Date.now();
  const performedExerciseId = randomUUID();
  const sessionItemId = randomUUID();
  const plannedSetId = randomUUID();
  const liveStructure = JSON.stringify({
    runId: run.id,
    blocks: [{
      id: randomUUID(), type: "single",
      items: [{
        performedExerciseId, sessionItemId, exerciseId, setCount: 1,
        setTargets: [{ id: plannedSetId, order: 0, setType: "normal" }],
      }],
    }],
  });
  db.insert(exercises).values({
    id: exerciseId, name: "Outdoor Run", type: "cardio", primaryMuscles: '["conditioning"]',
    secondaryMuscles: '["quadriceps","calves"]', aliases: '["run","running"]',
    createdAt: now, updatedAt: now, lastUsedAt: run.endedAt,
  }).onConflictDoNothing().run();
  db.insert(sessions).values({
    id: run.id, title: "Outdoor Run", status: "finished", sourceType: "freeform", liveStructure,
    startedAt: run.startedAt, endedAt: run.endedAt, createdAt: now, updatedAt: now,
  }).run();
  db.insert(sessionSetLogs).values({
    id: randomUUID(), sessionId: run.id, performedExerciseId, sessionItemId, exerciseId, plannedSetId,
    order: 0, setType: "normal", status: "logged", loggedAt: run.endedAt,
    durationSec: run.durationSec, distanceM: run.distanceM,
    enteredDistance: run.distanceM, enteredDistanceUnit: "m",
  }).run();
  db.insert(runRecordings).values({ sessionId: run.id, uploadedAt: now, recording }).run();
  return 201;
});
