import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, sqlite } from "../db/client";
import { profiles, sessions, sessionSetLogs, settings, weightLogs } from "../db/schema";
import type { HealthConnectRecord, HealthConnectSummary } from "../shared/health-connect";

type Provider = "android" | "google";
type Link = { id: string; modifiedAt: number; fingerprint: string };
const titles = { run: "Run", walk: "Walk", cycle: "Cycling", strength: "Strength training" };

function weightDate(at: number) {
  const timezone = db.select({ zone: settings.timezone }).from(settings).get()?.zone ?? "America/Chicago";
  try {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: timezone }).format(at);
  } catch {
    return new Date(at).toISOString().slice(0, 10);
  }
}

function saveWeight(r: Extract<HealthConnectRecord, { kind: "weight" }>, id: string, now: number, updating: boolean, provider: Provider) {
  const values = { weightKg: r.weightKg, date: r.date ?? weightDate(r.startedAt), createdAt: now };
  if (updating) {
    return db.update(weightLogs).set(values).where(eq(weightLogs.id, id)).returning().get();
  }
  // Use the same first profile and first-visit default as the profile screen.
  const profile = db.select({ id: profiles.id }).from(profiles).orderBy(profiles.createdAt, profiles.id).get()
    ?? db.insert(profiles).values({
      id: randomUUID(), name: "My Profile", createdAt: now, updatedAt: now,
    }).returning({ id: profiles.id }).get();
  return db.insert(weightLogs).values({
    ...values, id, profileId: profile.id, note: provider === "google" ? "Google Health" : "Health Connect • " + r.source,
  }).returning().get();
}

function saveSession(r: Exclude<HealthConnectRecord, { kind: "weight" }>, id: string, now: number, updating: boolean, provider: Provider) {
  const { startedAt, endedAt, kind, source, distanceM, avgHeartRate } = r;
  const healthConnect: HealthConnectSummary = {
    provider: provider === "google" ? "google" : undefined,
    kind, source, distanceM, avgHeartRate, durationSec: Math.max(1, Math.round((endedAt - startedAt) / 1000)),
  };
  const values = {
    title: titles[kind], startedAt, endedAt, updatedAt: now,
    liveStructure: JSON.stringify({ blocks: [], healthConnect }),
  };
  if (updating) return db.update(sessions).set(values).where(eq(sessions.id, id)).returning().get();
  return db.insert(sessions).values({
    ...values, id, status: "finished", sourceType: "freeform", createdAt: now,
  }).returning().get();
}

function fingerprint(row: object) {
  return createHash("sha256").update(JSON.stringify(row)).digest("hex");
}

export function healthImporter(provider: Provider = "android") {
  // Keep links after a local deletion so a later phone scan cannot resurrect it.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS health_imports (
      source TEXT NOT NULL, external_id TEXT NOT NULL, id TEXT NOT NULL UNIQUE,
      modified_at INTEGER NOT NULL, fingerprint TEXT NOT NULL,
      PRIMARY KEY (source, external_id)
    );
    CREATE TABLE IF NOT EXISTS health_import_events (
      id TEXT PRIMARY KEY REFERENCES health_imports(id) ON DELETE CASCADE,
      provider TEXT NOT NULL, event_key TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS health_import_event_key ON health_import_events(event_key);
  `);
  // Google assigns its own ID to an Android record. Match across transports
  // only, so independently identified records from the same feed stay separate.
  const duplicate = sqlite.query(`
    SELECT 1 FROM health_import_events WHERE event_key = ? AND provider != ? LIMIT 1
  `);
  const indexEvent = sqlite.query(`
    INSERT INTO health_import_events (id, provider, event_key) VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET event_key = excluded.event_key WHERE event_key != excluded.event_key
  `);
  const find = sqlite.query<Link, [string, string]>(`
    SELECT id, modified_at AS modifiedAt, fingerprint FROM health_imports WHERE source = ? AND external_id = ?
  `);
  const remember = sqlite.query(`
    INSERT INTO health_imports (source, external_id, id, modified_at, fingerprint) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(source, external_id) DO UPDATE SET
      modified_at = excluded.modified_at, fingerprint = excluded.fingerprint
  `);

  return sqlite.transaction((records: HealthConnectRecord[]) => {
    let accepted = 0;
    for (let r of records) {
      const prior = find.get(r.source, r.externalId);
      const event = fingerprint([r.source, r.kind, r.startedAt, r.endedAt]);
      if (!prior && duplicate.get(event, provider)) continue;
      const id = prior?.id ?? randomUUID();
      if (prior) {
        if (prior.modifiedAt > r.modifiedAt) continue;
        indexEvent.run(id, provider, event);
        if (prior.modifiedAt === r.modifiedAt && r.kind === "weight") continue;
        const local = r.kind === "weight"
          ? db.select().from(weightLogs).where(eq(weightLogs.id, id)).get()
          : db.select().from(sessions).where(eq(sessions.id, id)).get();
        if (!local || fingerprint(local) !== prior.fingerprint) continue;
        // Google weight samples have no update timestamp. Avoid rewriting
        // identical measurements each time we poll the overlapping window.
        if (provider === "google" && r.kind === "weight" && "weightKg" in local &&
          r.weightKg === local.weightKg && (!r.date || local.date === r.date)) continue;
        if (r.kind !== "weight" && "liveStructure" in local) {
          // A newly granted permission can reveal older samples without changing the
          // session timestamp. At equal versions, fill gaps only. Missing samples
          // (e.g. permission revoked) never erase previously imported metrics.
          const previous: HealthConnectSummary = JSON.parse(local.liveStructure).healthConnect;
          if (prior.modifiedAt === r.modifiedAt) {
            const distanceM = previous.distanceM ?? r.distanceM;
            const avgHeartRate = previous.avgHeartRate ?? r.avgHeartRate;
            if (previous.distanceM === distanceM && previous.avgHeartRate === avgHeartRate) continue;
            r = { ...r, kind: previous.kind, startedAt: local.startedAt, endedAt: local.endedAt!, distanceM, avgHeartRate };
          } else {
            r = { ...r, distanceM: r.distanceM ?? previous.distanceM, avgHeartRate: r.avgHeartRate ?? previous.avgHeartRate };
          }
          if (db.select({ id: sessionSetLogs.id }).from(sessionSetLogs)
            .where(eq(sessionSetLogs.sessionId, id)).get()) continue;
        }
      }
      const now = Date.now();
      const saved = r.kind === "weight" ? saveWeight(r, id, now, !!prior, provider) : saveSession(r, id, now, !!prior, provider);
      remember.run(r.source, r.externalId, id, r.modifiedAt, fingerprint(saved));
      if (!prior) indexEvent.run(id, provider, event);
      accepted++;
    }
    return accepted;
  });
}
