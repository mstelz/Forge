import { useMemo, useState } from "react";
import { Link, useOutletContext } from "react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { listLibraryExercises } from "../../db/queries";
import { useEquipment } from "../../hooks/use-equipment";
import type { AppShellOutletContext } from "../../layouts/app-shell";
import { ExerciseRow } from "./row";
import { LibraryFilters, emptyFilters } from "./library-filters";
import { useFilteredExercises } from "./use-filtered-exercises";
import { FullEmptyState, ZeroMatchState, ListSkeleton } from "./empty-states";

export function ExerciseListPage() {
  const { openDrawer } = useOutletContext<AppShellOutletContext>();
  const exercises = useLiveQuery(listLibraryExercises);
  const isLoading = exercises === undefined;
  const { data: equipment } = useEquipment();

  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState(emptyFilters);

  const equipmentById = useMemo(() => {
    const m = new Map<string, NonNullable<typeof equipment>[number]>();
    for (const eq of equipment ?? []) m.set(eq.id, eq);
    return m;
  }, [equipment]);

  const filtered = useFilteredExercises(exercises, { search, ...filters });
  const clearAll = () => {
    setSearch("");
    setFilters(emptyFilters());
  };

  const totalCount = exercises?.length ?? 0;
  const hasActiveFilters =
    search.length > 0 || filters.type !== "all" || filters.muscle !== "all" || filters.equipmentIds.size > 0;

  return (
    <>
      <div className="sticky top-0 z-10 bg-[var(--bg)] border-b border-[var(--border)]">
        <header className="flex items-center justify-between gap-2 px-4 pt-4 pb-3">
          <button
            type="button"
            onClick={openDrawer}
            aria-label="Open navigation"
            className="rounded-md p-2 text-[var(--text-muted)] hover:text-[var(--text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <HamburgerIcon />
          </button>
          <h1 className="flex-1 text-center text-xs font-semibold uppercase tracking-[0.18em] text-[var(--text)]">
            Exercise Library
          </h1>
          <Link
            to="/exercises/new"
            aria-label="Create exercise"
            className="rounded-md p-2 text-[var(--accent)] hover:text-[var(--accent-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <PlusIcon />
          </Link>
        </header>

        <LibraryFilters
          search={search}
          onSearch={setSearch}
          filters={filters}
          onChange={setFilters}
          exercises={exercises}
          equipment={equipment ?? []}
        />
      </div>

      <main className="flex-1 px-4 pt-4 pb-8">
        {isLoading ? (
          <ListSkeleton />
        ) : totalCount === 0 ? (
          <FullEmptyState />
        ) : filtered.length === 0 ? (
          <ZeroMatchState onClear={clearAll} />
        ) : (
          <ul className="space-y-2">
            {filtered.map((e) => (
              <li key={e.id}>
                <ExerciseRow exercise={e} equipmentById={equipmentById} />
              </li>
            ))}
          </ul>
        )}
        {!isLoading && hasActiveFilters && filtered.length > 0 ? (
          <p className="mt-4 text-center text-[10px] uppercase tracking-wider text-[var(--text-subtle)]">
            {filtered.length} of {totalCount}
          </p>
        ) : null}
      </main>
    </>
  );
}

function HamburgerIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
