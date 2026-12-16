import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { forgeDB } from "../forge-db";
import { listLibraryExercises } from "../queries";
import { ExerciseRow } from "../../pages/exercises/row";
import exercises from "../../seed/exercises.json";
import type { FakeForgeDB } from "./fake-forge-db";

vi.mock("../forge-db", async () => ({
  forgeDB: (await import("./fake-forge-db")).createFakeForgeDB(),
}));

const db = forgeDB as unknown as FakeForgeDB;
const squat = exercises.find((exercise) => exercise.name === "Back Squat")!;

beforeEach(async () => {
  db.__reset();
  await db.exercises.add(squat);
});

it("shows the last workout for an existing exercise with a finished set", async () => {
  await db.sessions.add({ id: "workout", status: "finished", endedAt: Date.now() });
  await db.sessionSetLogs.add({
    id: "set", exerciseId: squat.id, sessionId: "workout", status: "logged", loggedAt: Date.now(),
  });
  const [exercise] = await listLibraryExercises();
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <ExerciseRow exercise={exercise!} equipmentById={new Map()} />
    </MemoryRouter>,
  );
  expect(html).toContain("TODAY");
  expect(html).toContain(">Strength</span>");
});

it("uses the latest completed workout date and falls back when that workout is removed", async () => {
  const set = { exerciseId: squat.id, status: "logged", loggedAt: 100 };
  await db.sessions.add({ id: "old", status: "finished", endedAt: 10 });
  await db.sessions.add({ id: "recent", status: "finished", endedAt: 20 });
  await db.sessions.add({ id: "later", status: "finished", endedAt: 30 });
  await db.sessions.add({ id: "active", status: "in_progress", startedAt: 40 });
  await db.sessionSetLogs.add({ ...set, id: "1", sessionId: "recent", status: "extra", reps: 5 });
  await db.sessionSetLogs.add({ ...set, id: "2", sessionId: "old" });
  await db.sessionSetLogs.add({ ...set, id: "3", sessionId: "later", status: "skipped" });
  await db.sessionSetLogs.add({ ...set, id: "4", sessionId: "later", status: "extra" });
  await db.sessionSetLogs.add({ ...set, id: "5", sessionId: "active" });
  await db.sessionSetLogs.add({ ...set, id: "6", sessionId: "later", exerciseId: "other" });

  const lastUsed = async () => (await listLibraryExercises())[0]!.lastUsedAt;
  expect(await lastUsed()).toBe(20);
  await db.sessions.delete("recent");
  expect(await lastUsed()).toBe(10);
  await db.sessions.delete("old");
  expect(await lastUsed()).toBeNull();
});
