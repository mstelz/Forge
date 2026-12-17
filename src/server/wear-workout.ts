import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db, sqlite } from "../db/client";
import { exercises, sessions, sessionSetLogs, settings } from "../db/schema";
import { LiveStructureSchema } from "../shared/session";
import { LogSetTypeEnum } from "../shared/session-log";
import { convertWeight, weightToKg } from "../client/lib/units";
import { changeTimer } from "../client/lib/rest-lock";
import { deriveCursor, parseLiveStructure, parseRestTimer } from "../client/pages/workout/logger/structure";
import { computeRestBackfill, startRestTimer } from "../client/pages/workout/logger/log-set-builders";
import { rowToSession, rowToLog } from "./routes/sessions";

export const logInput = z.object({
  sessionId: z.guid(), id: z.string().length(64), reps: z.int().min(1).max(999),
  weight: z.number().min(0).max(9999.99).nullable(), unit: z.enum(["kg", "lb"]),
});
export const restInput = z.object({
  sessionId: z.guid(), deadline: z.int().positive(), action: z.enum(["extend", "skip"]),
});

export function runningDeadline(json: string | null): number | null {
  const timer = parseRestTimer(json);
  if (timer?.status !== "running" || !Number.isSafeInteger(timer.startedAt) ||
      !Number.isSafeInteger(timer.durationSec) || timer.durationSec <= 0) return null;
  const end = timer.startedAt! + timer.durationSec * 1000;
  return Number.isSafeInteger(end) && end > Date.now() ? end : null;
}

function activeSession() {
  const row = db.select().from(sessions)
    .where(and(eq(sessions.status, "in_progress"), isNull(sessions.archivedAt)))
    .orderBy(desc(sessions.startedAt)).get();
  return row ? rowToSession(row) : null;
}

function readWorkout() {
  const session = activeSession();
  const summary = { sessionId: session?.id ?? null, deadline: runningDeadline(session?.restTimer ?? null) };
  const idle = (message: string) => ({ view: { ...summary, set: null, message }, target: null });
  if (!session) return idle("Start a workout on your phone");
  if (session.pausedAt != null) return idle("Workout paused");
  const structure = parseLiveStructure(session.liveStructure);
  const live = LiveStructureSchema.safeParse(structure);
  if (!live.success || !live.data.blocks.length) return idle("Check workout on phone");
  const logs = db.select().from(sessionSetLogs).where(eq(sessionSetLogs.sessionId, session.id))
    .orderBy(desc(sessionSetLogs.loggedAt)).all().map(rowToLog);
  // The shared validator retains optional targets and rest values as passthrough fields.
  const cursor = deriveCursor(structure, logs);
  if (!cursor) return idle("All sets done. Finish on phone");
  const block = live.data.blocks[cursor.blockIdx]!;
  const item = block.items[cursor.itemIdx]!;
  const slot = item.setTargets[cursor.slotIdx]!;
  const exercise = db.select().from(exercises).where(eq(exercises.id, item.exerciseId)).get();
  const setType = LogSetTypeEnum.safeParse(slot.setType);
  if (!exercise || exercise.type === "cardio" || !setType.success) return idle("Log this set on phone");
  const unit = db.select().from(settings).get()?.weightUnit === "lb" ? "lb" : "kg";
  const previous = logs.find(log => log.status === "logged" && log.exerciseId === item.exerciseId);
  const weight = previous?.weightKg == null ? null : Math.round(convertWeight(previous.weightKg, unit) * 100) / 100;
  const reps = z.int().min(1).max(999).catch(0).parse(slot.reps ?? slot.repsMin ?? item.uniformReps ?? previous?.reps);
  const restSec = z.int().min(0).max(86400).catch(90).parse(block.restSec ?? item.restSec);
  // Include the plan and slot identity, but let timer edits leave a rep entry intact.
  const id = createHash("sha256").update(JSON.stringify([session.id, session.liveStructure, cursor, unit])).digest("hex");
  const set = { id, exercise: exercise.name, index: cursor.slotIdx + 1, total: item.setTargets.length,
    reps: reps || null, weight, unit, restSec };
  return { view: { ...summary, set, message: null }, target: { session, logs, slot, item, setType: setType.data, set } };
}

export function workout() {
  return readWorkout().view;
}

export const applyWorkout = sqlite.transaction((input: z.infer<typeof logInput> | z.infer<typeof restInput>) => {
  const now = Date.now();
  const session = activeSession();
  if (!session || session.id !== input.sessionId || session.pausedAt != null) return null;
  let restTimer: string | null;
  if ("action" in input) {
    if (runningDeadline(session.restTimer) !== input.deadline) return null;
    const next = changeTimer(parseRestTimer(session.restTimer), input.deadline, input.action, now);
    if (!next) return null;
    restTimer = JSON.stringify(next);
  } else {
    const { target } = readWorkout();
    if (!target || target.set.id !== input.id || target.set.unit !== input.unit) return null;
    const { item, slot, logs, setType, set } = target;
    const prev = computeRestBackfill(logs, now);
    if (prev) db.update(sessionSetLogs).set({ restAfterSec: prev.restAfterSec }).where(eq(sessionSetLogs.id, prev.id)).run();
    db.insert(sessionSetLogs).values({
      id: randomUUID(), sessionId: session.id, performedExerciseId: item.performedExerciseId,
      sessionItemId: item.sessionItemId, exerciseId: item.exerciseId, plannedSetId: slot.id,
      order: logs.filter(log => log.status === "logged").length, setType, status: "logged", loggedAt: now,
      reps: input.reps, enteredWeight: input.weight, enteredWeightUnit: input.weight == null ? null : input.unit,
      weightKg: input.weight == null ? null : weightToKg(input.weight, input.unit),
    }).run();
    restTimer = startRestTimer(session, set.restSec, now).restTimer;
  }
  db.update(sessions).set({ restTimer, updatedAt: Math.max(session.updatedAt + 1, now) })
    .where(eq(sessions.id, session.id)).run();
  return workout();
});
