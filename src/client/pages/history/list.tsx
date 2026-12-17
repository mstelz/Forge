import { healthProviderName } from "../../lib/health-connect";
import { useState, useMemo, useContext, useEffect } from "react";
import { Link, useOutletContext } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { liveQuery } from "dexie";
import { useHistorySessions, useHistorySummary } from "../../hooks/use-history";
import { forgeDB } from "../../db/forge-db";
import type { AppShellOutletContext } from "../../layouts/app-shell";
import type { HistoryFilter } from "../../../shared/history";
import type { SessionSummary } from "../../../shared/history";
import { SettingsContext } from "../../contexts/settings-context";
import { formatDurationMs } from "../../lib/time";
import { formatWeightCompact } from "../../lib/units";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type RangeFilter = HistoryFilter["range"];

function formatDayHeader(ts: number): string {
  const d = new Date(ts);
  const month = d.toLocaleDateString("en-US", { month: "short" }).toUpperCase();
  const day = d.getDate().toString().padStart(2, "0");
  const weekday = d.toLocaleDateString("en-US", { weekday: "long" }).toUpperCase();
  return `${month} ${day} · ${weekday}`;
}

function groupByDay(sessions: SessionSummary[]): { label: string; day: string; sessions: SessionSummary[] }[] {
  const groups = new Map<string, SessionSummary[]>();
  const order: string[] = [];
  for (const s of sessions) {
    const d = new Date(s.endedAt);
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    if (!groups.has(key)) {
      groups.set(key, []);
      order.push(key);
    }
    groups.get(key)!.push(s);
  }
  return order.map((key) => {
    const day = groups.get(key)![0]!.endedAt;
    return {
      label: formatDayHeader(day),
      day: key,
      sessions: groups.get(key)!,
    };
  });
}

function sessionSubtitle(s: SessionSummary): string {
  if (s.sourceType === "routine" && s.sourceRoutineName) return s.sourceRoutineName;
  return "";
}

function formatMins(ms: number): string {
  return String(Math.round(ms / 60000));
}

/** Resolves the display title for a session row. */
export function deriveSessionTitle(
  session: Pick<SessionSummary, "title">,
  exerciseName?: string,
): string {
  return session.title ?? exerciseName ?? "Freeform";
}

/** Fetches exercise names for freeform sessions that have exactly one exercise. */
function useFreeformExerciseNames(sessions: SessionSummary[]) {
  const qc = useQueryClient();
  const ids = useMemo(
    () =>
      sessions
        .filter((s) => s.sourceType === "freeform" && s.exerciseCount === 1 && !s.title)
        .map((s) => s.id),
    [sessions],
  );
  const key = ids.join(",");

  useEffect(() => {
    if (ids.length === 0) return;
    const sub = liveQuery(() =>
      forgeDB.sessionSetLogs.where("sessionId").anyOf(ids).count(),
    ).subscribe({
      next: () => qc.invalidateQueries({ queryKey: ["freeform-exercise-names", key] }),
    });
    return () => sub.unsubscribe();
  }, [key, ids, qc]);

  return useQuery({
    queryKey: ["freeform-exercise-names", key],
    queryFn: async () => {
      if (ids.length === 0) return new Map<string, string>();
      const logs = await forgeDB.sessionSetLogs
        .where("sessionId")
        .anyOf(ids)
        .filter((l) => l.status === "logged")
        .toArray();
      const exerciseIdBySession = new Map<string, string>();
      for (const log of logs) {
        if (!exerciseIdBySession.has(log.sessionId))
          exerciseIdBySession.set(log.sessionId, log.exerciseId);
      }
      const result = new Map<string, string>();
      for (const [sessionId, exerciseId] of exerciseIdBySession) {
        const ex = await forgeDB.exercises.get(exerciseId);
        if (ex) result.set(sessionId, ex.name);
      }
      return result;
    },
    enabled: ids.length > 0,
    placeholderData: new Map<string, string>(),
  });
}

// ---------------------------------------------------------------------------
// Filter chips
// ---------------------------------------------------------------------------

const FILTERS: { label: string; value: RangeFilter }[] = [
  { label: "All", value: "all" },
  { label: "Week", value: "week" },
  { label: "Month", value: "month" },
  { label: "Year", value: "year" },
];

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function HistoryListPage() {
  const { openDrawer } = useOutletContext<AppShellOutletContext>();
  const { weightUnit } = useContext(SettingsContext);
  const [range, setRange] = useState<RangeFilter>("all");
  const [searchOpen, setSearchOpen] = useState(false);
  const [q, setQ] = useState("");

  const filters: Partial<HistoryFilter> = useMemo(() => {
    const f: Partial<HistoryFilter> = { range };
    if (q.trim()) f.q = q.trim();
    return f;
  }, [range, q]);

  const { data: sessions, isLoading } = useHistorySessions(filters);
  const { data: summary } = useHistorySummary(filters);
  const { data: exerciseNameMap } = useFreeformExerciseNames(sessions ?? []);

  const grouped = useMemo(() => groupByDay(sessions ?? []), [sessions]);

  const totalSessions = summary?.totalSessions ?? 0;
  const totalVolumeKg = summary?.totalVolumeKg ?? 0;
  const totalSets = summary?.totalSets ?? 0;
  const totalExercises = summary?.totalExercises ?? 0;
  const totalDurationMs = summary?.totalDurationMs ?? 0;

  return (
    <>
      <header className="sticky top-0 z-10 bg-[var(--bg)] px-4 pt-4 pb-0">
        <div className="flex items-center justify-between gap-2 pb-3">
          <button
            type="button"
            onClick={openDrawer}
            aria-label="Open navigation"
            className="rounded-md p-2 text-[var(--text-muted)] hover:text-[var(--text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <HamburgerIcon />
          </button>
          <h1 className="flex-1 text-center text-xs font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">
            History
          </h1>
          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            aria-label="Toggle search"
            className="rounded-md p-2 text-[var(--text-muted)] hover:text-[var(--text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <SearchIcon />
          </button>
        </div>

        {searchOpen ? (
          <div className="pb-2">
            <input
              type="search"
              placeholder="Search workouts…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="w-full rounded-md bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] placeholder:text-[var(--text-subtle)] border border-[var(--border)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            />
          </div>
        ) : null}

        <div className="mb-3 divide-y divide-[var(--border)] rounded-[var(--radius-card)] bg-[var(--surface)]">
          <div className="grid grid-cols-3 divide-x divide-[var(--border)] py-2">
            <SummaryTile label="Sessions" value={String(totalSessions)} />
            <SummaryTile label="Sets" value={String(totalSets)} />
            <SummaryTile label="Exercises" value={String(totalExercises)} />
          </div>
          <div className="grid grid-cols-2 divide-x divide-[var(--border)] py-2">
            <SummaryTile label="Volume" value={formatWeightCompact(totalVolumeKg, weightUnit)} />
            <SummaryTile label="Time" value={formatDurationMs(totalDurationMs)} />
          </div>
        </div>

        {/* Filter chips */}
        <div className="grid grid-cols-[0.65fr_1fr_1.15fr_1fr] gap-1.5 pb-3">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={range === f.value}
              onClick={() => setRange(f.value)}
              className={[
                "rounded-full py-2 text-xs font-semibold uppercase tracking-wider transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
                range === f.value
                  ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                  : "bg-[var(--surface)] text-[var(--text-muted)] hover:bg-[var(--surface-elevated)]",
              ].join(" ")}
            >
              {f.value !== "all" && <span className="max-[440px]:sr-only">This </span>}
              {f.label}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 px-4 pb-8">
        {isLoading ? (
          <ListSkeleton />
        ) : (sessions ?? []).length === 0 ? (
          <EmptyState />
        ) : (
          <div className="space-y-6">
            {grouped.map((group) => (
              <div key={group.day}>
                <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--text-subtle)] sticky top-[var(--header-height,0)] bg-[var(--bg)] py-1">
                  {group.label}
                </p>
                <ul className="space-y-2">
                  {group.sessions.map((s) => (
                    <li key={s.id}>
                      <SessionRow session={s} exerciseName={exerciseNameMap?.get(s.id)} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </main>
    </>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function SummaryTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-1 text-center wrap-anywhere">
      <p className="text-lg leading-tight font-bold tabular-nums text-[var(--text)]">{value}</p>
      <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
        {label}
      </p>
    </div>
  );
}

function SessionRow({ session, exerciseName }: { session: SessionSummary; exerciseName?: string }) {
  const d = new Date(session.endedAt);
  const dayNum = d.getDate();
  const subtitle = sessionSubtitle(session);
  const microLine = session.healthConnect ? `${healthProviderName(session.healthConnect)} · ${formatMins(session.durationMs)} min` : [
    `${session.exerciseCount} exercises`,
    `${session.setCount} sets`,
    `${formatMins(session.durationMs)} min`,
  ].join(" · ");

  return (
    <Link
      to={`/workout/sessions/${session.id}`}
      className="flex items-center gap-3 rounded-[var(--radius-card)] bg-[var(--surface)] px-3 py-3 hover:bg-[var(--surface-elevated)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
    >
      {/* Day number tile */}
      <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md bg-[var(--accent)] text-lg font-bold text-[var(--accent-fg)]">
        {dayNum}
      </div>

      <div className="flex-1 min-w-0">
        <p className="truncate text-sm font-bold text-[var(--text)]">
          {deriveSessionTitle(session, exerciseName)}
        </p>
        {subtitle ? (
          <p className="truncate text-xs text-[var(--text-muted)]">{subtitle}</p>
        ) : null}
        <p className="mt-0.5 text-[10px] uppercase tracking-[0.12em] text-[var(--text-subtle)]">
          {microLine}
        </p>
      </div>

      <div className="flex items-center gap-2">
        {session.hasPr ? (
          <span className="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide bg-[var(--accent)]/20 text-[var(--accent)]">
            PR
          </span>
        ) : null}
        <ChevronRightIcon />
      </div>
    </Link>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
      <p className="text-sm text-[var(--text-muted)]">
        No sessions yet — finish a workout to see history here.
      </p>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-16 animate-pulse rounded-[var(--radius-card)] bg-[var(--surface)]" />
      ))}
    </div>
  );
}

function HamburgerIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.35-4.35" />
    </svg>
  );
}

function ChevronRightIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-[var(--text-subtle)]">
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}
