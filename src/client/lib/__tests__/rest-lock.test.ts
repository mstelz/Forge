import { expect, it } from "vitest";
import { changeTimer, deadline } from "../rest-lock";

const timer = { status: "running" as const, startedAt: 1000, durationSec: 60, remainingSec: 60, pausedAt: null };
it("extends from the original deadline and ignores superseded pushes", () => {
  const extended = changeTimer(timer, 61000, "extend", 30000)!;
  expect(deadline(extended)).toBe(91000);
  expect(changeTimer(extended, 61000, "expire", 61001)).toBeNull();
  expect(changeTimer(extended, 91000, "skip", 60000)?.status).toBe("idle");
});
it("ignores paused, premature and stale alarms", () => {
  expect(changeTimer({ ...timer, status: "paused" }, 61000, "expire", 61000)).toBeNull();
  expect(changeTimer(timer, 61000, "expire", 60999)).toBeNull();
  expect(changeTimer(timer, 61000, "expire", 91001)).toBeNull();
  expect(changeTimer(timer, 61000, "expire", 61100)?.status).toBe("idle");
});
