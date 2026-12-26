import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

// Minimal in-memory stand-in for the Dexie tables reconcile touches (the unit
// tests run in node, with no IndexedDB).
const db = vi.hoisted(() => {
  const table = (key: string) => {
    const rows = new Map<string, Record<string, unknown>>();
    return {
      rows,
      get: async (id: string) => rows.get(id),
      put: async (row: Record<string, unknown>) => void rows.set(row[key] as string, row),
      delete: async (id: string) => void rows.delete(id),
      toArray: async () => [...rows.values()],
    };
  };
  return {
    meta: table("key"),
    pendingWrites: table("id"),
    exercises: table("id"),
    equipment: table("id"),
    routines: table("id"),
    programs: table("id"),
    goals: table("id"),
    sessions: table("id"),
    sessionSetLogs: table("id"),
    programRuns: table("id"),
    profiles: table("id"),
    weightLogs: table("id"),
    transaction: async (_mode: string, _table: unknown, fn: () => Promise<void>) => fn(),
  };
});
vi.mock("../../db/forge-db", () => ({ forgeDB: db }));
vi.mock("../program-run-reconciler", () => ({ reconcileProgramRuns: async () => {} }));
vi.mock("../sync-logger", () => ({ syncLog: () => {} }));

import { reconcileNow } from "../reconcile";

const BODIES: Record<string, unknown> = {
  "/api/v1/exercises": { exercises: [] },
  "/api/v1/equipment": { equipment: [] },
  "/api/v1/routines": { routines: [] },
  "/api/v1/sessions": { sessions: [] },
  "/api/v1/sessions/logs": { logs: [] },
  "/api/v1/programs": { programs: [] },
  "/api/v1/program-runs": { runs: [] },
  "/api/v1/goals": { goals: [] },
  "/api/v1/profile": { profiles: [] },
  "/api/v1/profile/weight-logs": { logs: [] },
};
const ENDPOINTS = Object.keys(BODIES);
const T0 = 1_800_000_000_000;
const MINUTE = 60_000;
const OVERLAP = 30_000;

let requests: URL[] = [];
type Reply = (path: string) => Response | undefined;

const serve = (reply: Reply = () => undefined) => {
  requests = [];
  vi.stubGlobal("fetch", async (url: string) => {
    const parsed = new URL(url, "http://forge.test");
    requests.push(parsed);
    return reply(parsed.pathname) ?? Response.json(BODIES[parsed.pathname]);
  });
};
const sinceValues = () => [...new Set(requests.map((r) => r.searchParams.get("since")))];

/** Run a cycle and return the `since` it asked every endpoint for. */
const cycleSince = async (reply?: Reply) => {
  serve(reply);
  await reconcileNow();
  expect(requests).toHaveLength(ENDPOINTS.length);
  const values = sinceValues();
  expect(values).toHaveLength(1);
  return values[0];
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  for (const t of Object.values(db)) if ("rows" in t) t.rows.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("reconcileNow cursor", () => {
  it("asks for changes since the previous complete cycle", async () => {
    expect(await cycleSince()).toBeNull();
    vi.setSystemTime(T0 + MINUTE);
    expect(await cycleSince()).toBe(String(T0 - OVERLAP));
  });

  it.each(ENDPOINTS)("does not advance when %s fails", async (failing) => {
    await cycleSince();
    vi.setSystemTime(T0 + 10 * MINUTE);
    await cycleSince((p) => (p === failing ? new Response("no", { status: 401 }) : undefined));
    expect(db.meta.rows.get("lastSyncAt")?.value).toBe(String(T0));

    vi.setSystemTime(T0 + 20 * MINUTE);
    expect(await cycleSince()).toBe(String(T0 - OVERLAP));
  });

  it("does not advance when the network is down", async () => {
    await cycleSince();
    vi.setSystemTime(T0 + 10 * MINUTE);
    await cycleSince(() => { throw new TypeError("Failed to fetch"); });
    vi.setSystemTime(T0 + 20 * MINUTE);
    expect(await cycleSince()).toBe(String(T0 - OVERLAP));
  });

  it("still merges the endpoints that answered, even beside a non-JSON login page", async () => {
    await cycleSince();
    await cycleSince((p) => {
      if (p === "/api/v1/exercises") return new Response("<html>Sign in</html>");
      if (p === "/api/v1/goals") return Response.json({ goals: [{ id: "g1" }] });
      return undefined;
    });
    expect(db.goals.rows.has("g1")).toBe(true);
  });

  it("uses the time the cycle started, so changes made during it are not skipped", async () => {
    await cycleSince(() => { vi.setSystemTime(T0 + 5 * MINUTE); return undefined; });
    vi.setSystemTime(T0 + 10 * MINUTE);
    expect(await cycleSince()).toBe(String(T0 - OVERLAP));
  });

  it("re-reads everything once, tombstones included, on devices with the old cursor", async () => {
    await db.meta.put({ key: "lastReconcileAt", value: String(T0 - MINUTE) });
    // since > 0 makes the server include deleted and archived rows.
    expect(await cycleSince(() => new Response("", { status: 503 }))).toBe("1");
    expect(await cycleSince()).toBe("1");
    vi.setSystemTime(T0 + MINUTE);
    expect(await cycleSince()).toBe(String(T0 - OVERLAP));
  });
});
