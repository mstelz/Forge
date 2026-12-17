import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { createHash } from "crypto";
import { readFileSync } from "fs";
import { db, sqlite } from "./client";

const MIGRATIONS_DIR = process.env.FORGE_MIGRATIONS_DIR ?? "./src/db/migrations";

// ⚠️ Migration self-healing shims — see docs/adrs/0008-migration-baseline-recovery.md
//
// These reconcile drizzle's `__drizzle_migrations` ledger with databases whose
// schema was changed out-of-band, so `migrate()` below doesn't crash on a
// "duplicate column" / "no such column". They are FRAGILE and load-bearing:
// removing them is only safe AFTER the one-time baseline reset described in
// ADR 0008 has been executed against each live database. Do not delete in
// isolation — the ADR runbook removes them as a coordinated step.

function recordLegacyMigration(tag: string, when: number) {
  const content = readFileSync(`${MIGRATIONS_DIR}/${tag}.sql`, "utf8");
  const hash = createHash("sha256").update(content).digest("hex");
  if (sqlite.query("SELECT 1 FROM __drizzle_migrations WHERE hash = ?").get(hash)) return;
  sqlite.query("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)").run(hash, when);
}

function hasColumn(table: string, column: string) {
  return sqlite.query("SELECT 1 FROM pragma_table_info(?) WHERE name = ?").get(table, column) != null;
}

// Old journal timestamps are out of order, and 0008, 0009 and 0011 lacked
// statement breakpoints. A high ledger timestamp can therefore coexist with
// missing schema. Check actual objects without replaying applied migrations.
function repairLegacySchema() {
  const add = (table: string, column: string, type: string) => {
    if (!hasColumn(table, column)) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN "${column}" ${type}`);
  };
  for (const tag of ["0005_settings_extended", "0010_profile_weight_log"]) {
    const sql = readFileSync(`${MIGRATIONS_DIR}/${tag}.sql`, "utf8");
    sqlite.exec(sql.replace(/CREATE (TABLE|INDEX) /g, "CREATE $1 IF NOT EXISTS "));
  }
  add("program_days", "overrides_json", "TEXT");
  add("program_runs", "week_zero_start_date", "INTEGER");
  add("program_days", "order", "INTEGER NOT NULL DEFAULT 0");
  add("program_days", "label", "TEXT");
  sqlite.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_program_days_program_week_day_order
    ON program_days(program_id, week_index, day_index, "order");
    DROP INDEX IF EXISTS idx_program_days_program_week_day;`);

  // An orphaned NOT NULL rpe_mode prevents inserting new routines. Preserve
  // values from pre-0009 databases before completing the column removal.
  for (const [table, column] of [
    ["routine_items", "rpe_mode"], ["routine_items", "uniform_rpe"], ["routine_set_targets", "rpe"],
  ] as const) {
    if (!hasColumn(table, column)) continue;
    if (sqlite.query(`SELECT 1 FROM ${table} WHERE ${column} IS NOT NULL LIMIT 1`).get()) {
      sqlite.exec(`CREATE TABLE IF NOT EXISTS legacy_rpe_values (
        source TEXT NOT NULL, id TEXT NOT NULL, value, PRIMARY KEY(source, id));
        INSERT INTO legacy_rpe_values SELECT '${column}', id, ${column} FROM ${table} WHERE ${column} IS NOT NULL;`);
    }
    sqlite.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
  }
  for (const table of ["exercises", "equipment", "routines", "goals", "programs"]) {
    add(table, "deleted_at", "INTEGER");
  }
  add("sessions", "archived_at", "INTEGER");
  add("program_run_day_states", "completed_at", "INTEGER");
}

export function migrateForge() {
  // Ensure the drizzle migrations table exists (idempotent — migrate() also does this).
  sqlite.exec(`CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)`);
  if (hasColumn("program_days", "overrides_json")) recordLegacyMigration("0006_program_day_overrides", 1779900000000);
  if (hasColumn("program_runs", "week_zero_start_date")) recordLegacyMigration("0007_program_run_week_zero", 1779910000000);
  if (hasColumn("program_days", "order")) recordLegacyMigration("0008_program_day_multi_workout", 1748390400000);
  // On a fresh install the table itself is absent. Recording a drop then
  // advances the ledger past settings, profiles, tombstones and more.
  if (hasColumn("routine_items", "id") && !hasColumn("routine_items", "rpe_mode")) {
    recordLegacyMigration("0009_remove_routine_rpe", 1748476800000);
  }
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  sqlite.transaction(repairLegacySchema)();
  console.log("migrations applied");
}
