import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// Vitest runs in Node. Exercise the actual Bun SQLite driver in an isolated
// process, including its handling of historical multi-statement migrations.
function checkMigration(setup: string) {
  return execFileSync("bun", ["-e", `
    import assert from "node:assert/strict";
    import { sqlite, db } from "./src/db/client";
    import { migrateForge } from "./src/db/migrations";
    import { migrate } from "drizzle-orm/bun-sqlite/migrator";
    ${setup}
    migrateForge();
    sqlite.exec("INSERT INTO equipment (id,name,created_at,updated_at) VALUES ('rack','Rack',1,1)");
    migrateForge();
    assert.equal(sqlite.query("SELECT name FROM equipment WHERE id='rack'").get().name, "Rack");
    for (const table of ["equipment","exercises","routines","programs","goals"]) {
      sqlite.query("SELECT deleted_at FROM " + table).all();
    }
    sqlite.query("SELECT id FROM settings").all();
    sqlite.query("SELECT id FROM profiles").all();
    sqlite.query("SELECT id FROM weight_logs").all();
    sqlite.query("SELECT label, overrides_json FROM program_days").all();
    sqlite.query("SELECT archived_at FROM sessions").all();
    sqlite.query("SELECT segments FROM session_set_logs").all();
    assert.deepEqual(sqlite.query("PRAGMA foreign_key_check").all(), []);
    const keys = sqlite.query("PRAGMA index_info(idx_program_days_program_week_day_order)").all();
    assert.deepEqual(keys.map(k => k.name), ["program_id","week_index","day_index","order"]);
    assert.equal(sqlite.query("PRAGMA index_info(idx_program_days_program_week_day)").all().length, 0);
    assert.equal(sqlite.query("SELECT 1 FROM pragma_table_info('routine_items') WHERE name='rpe_mode'").get(), null);
    console.log("schema verified");
  `], { encoding: "utf8", env: { ...process.env, FORGE_DB_PATH: ":memory:", FORGE_MIGRATIONS_DIR: "./src/db/migrations" } });
}

describe("Forge SQLite migrations", () => {
  it("initializes an empty database and restarts safely", () => {
    expect(checkMigration("")).toContain("schema verified");
  });

  it("repairs skipped migrations despite a current ledger and partially present columns", () => {
    expect(checkMigration(`
      sqlite.exec("CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash TEXT NOT NULL, created_at numeric)");
      sqlite.exec("INSERT INTO __drizzle_migrations(hash, created_at) VALUES ('legacy',1748476800000)");
      migrate(db, { migrationsFolder: "./src/db/migrations" });
      sqlite.exec("ALTER TABLE equipment ADD COLUMN deleted_at INTEGER");
      sqlite.exec("INSERT INTO routines (id,name,created_at,updated_at) VALUES ('r','Routine',1,1)");
      sqlite.exec("INSERT INTO routine_blocks (id,routine_id,[order],type) VALUES ('b','r',0,'single')");
      sqlite.exec("INSERT INTO routine_items (id,block_id,routine_id,[order],exercise_id,set_count,rep_mode,rpe_mode,set_type_mode) VALUES ('i','b','r',0,'e',1,'uniform','per_set','uniform')");
      migrateForge();
      assert.equal(sqlite.query("SELECT value FROM legacy_rpe_values WHERE id='i'").get().value, "per_set");
      assert.equal(sqlite.query("SELECT exercise_id FROM routine_items WHERE id='i'").get().exercise_id, "e");
    `)).toContain("schema verified");
  });
});
