import type { RestTimerData } from "../pages/workout/logger/types";

export function deadline(timer: RestTimerData) {
  return timer.status === "running" && timer.startedAt != null
    ? timer.startedAt + timer.durationSec * 1000 : null;
}

export function changeTimer(timer: RestTimerData, expected: number, action: string, now: number): RestTimerData | null {
  if (deadline(timer) !== expected) return null;
  if (action === "expire") {
    if (now < expected || now - expected > 30000) return null;
  } else if (now >= expected) return null;
  if (action === "extend") return { ...timer, durationSec: timer.durationSec + 30, remainingSec: Math.ceil((expected - now) / 1000) + 30 };
  if (action === "skip" || action === "expire") return { ...timer, status: "idle", remainingSec: 0 };
  return null;
}
