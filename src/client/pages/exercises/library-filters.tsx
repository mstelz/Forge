import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { SlidersHorizontal, X } from "lucide-react";
import type { Equipment, Exercise } from "../../../shared";
import { MUSCLE_VALUES } from "../../../shared/enums";
import { MUSCLE_LABEL } from "./row";
import { TYPE_CHIPS } from "./filter-chips";
import { SearchInput } from "./search";
import { useFilteredExercises, type ExerciseFilters } from "./use-filtered-exercises";

type Filters = Omit<ExerciseFilters, "search">;

export function emptyFilters(): Filters {
  return { type: "all", muscle: "all", equipmentIds: new Set() };
}

type Props = {
  search: string;
  onSearch: (value: string) => void;
  filters: Filters;
  onChange: (filters: Filters) => void;
  exercises: Exercise[] | undefined;
  equipment: Equipment[];
};

type Choice = { key: string; label: string; selected: boolean; toggle: () => void };

function choices(filters: Filters, change: Props["onChange"], equipment: Equipment[]) {
  return {
    Type: TYPE_CHIPS.filter((c) => c.value !== "all").map(({ label, value }) => ({
      key: "type:" + value,
      label,
      selected: filters.type === value,
      toggle: () => change({ ...filters, type: filters.type === value ? "all" : value }),
    })),
    Muscle: MUSCLE_VALUES.map((value) => ({
      key: "muscle:" + value,
      label: MUSCLE_LABEL[value] ?? value,
      selected: filters.muscle === value,
      toggle: () => change({ ...filters, muscle: filters.muscle === value ? "all" : value }),
    })),
    Equipment: equipment.map(({ id, name }) => ({
      key: id,
      label: name,
      selected: filters.equipmentIds.has(id),
      toggle: () => {
        const equipmentIds = new Set(filters.equipmentIds);
        if (equipmentIds.has(id)) equipmentIds.delete(id);
        else equipmentIds.add(id);
        change({ ...filters, equipmentIds });
      },
    })),
  };
}

export function LibraryFilters(props: Props) {
  const { search, onSearch, filters, onChange, equipment } = props;
  const active = Object.values(choices(filters, onChange, equipment)).flat().filter((c) => c.selected);

  return (
    <div className="space-y-2 px-4 pb-3">
      <div className="flex gap-2">
        <SearchInput className="min-w-0 flex-1" value={search} onChange={onSearch} />
        <Dialog.Root>
          <Dialog.Trigger
            aria-label={active.length ? `Filters, ${active.length} active` : "Filters"}
            className="relative grid size-11 shrink-0 place-items-center rounded-[var(--radius-card)] bg-[var(--surface)] text-[var(--text)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <SlidersHorizontal size={19} aria-hidden />
            {active.length > 0 && (
              <span className="absolute -right-1 -top-1 rounded-full bg-[var(--accent)] px-1.5 text-[11px] font-bold leading-[18px] text-[var(--accent-fg)]">
                {active.length}
              </span>
            )}
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60" />
            <Dialog.Content aria-describedby={undefined} className="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[90dvh] max-w-md flex-col rounded-t-[20px] bg-[var(--surface)] px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] text-[var(--text)]">
              <FilterSheet {...props} />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
      {active.length > 0 && (
        <div className="flex max-h-[22dvh] flex-wrap gap-1.5 overflow-y-auto">
          {active.map(({ key, label, toggle }) => (
            <button key={key} type="button" aria-label={`Remove ${label} filter`} onClick={toggle}
              className="flex min-h-8 max-w-full items-center gap-1 rounded-lg bg-[var(--accent)]/10 px-2.5 text-xs font-medium text-[var(--text)]">
              <span className="truncate">{label}</span>
              <X size={13} className="shrink-0 text-[var(--accent)]" aria-hidden />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Mounted only while the dialog is open, so dismissal discards unapplied changes.
function FilterSheet({ filters, search, equipment, exercises, onChange }: Props) {
  const [draft, setDraft] = useState(filters);
  const count = useFilteredExercises(exercises, { search, ...draft }).length;
  const groups: Record<string, Choice[]> = choices(draft, setDraft, equipment);

  return (
    <>
      <div className="mx-auto h-1 w-9 shrink-0 rounded-full bg-[var(--border-strong)]" />
      <div className="flex items-center justify-between py-1">
        <Dialog.Title className="text-lg font-semibold">Filters</Dialog.Title>
        <button type="button" className="ml-auto h-11 px-3 text-sm font-medium text-[var(--text)]" onClick={() => setDraft(emptyFilters())}>
          Reset
        </button>
        <Dialog.Close aria-label="Close filters" className="grid size-10 place-items-center text-[var(--text-muted)]">
          <X size={18} />
        </Dialog.Close>
      </div>
      <div className="space-y-5 overflow-y-auto overscroll-contain pb-2">
        {Object.entries(groups).map(([name, options]) => options.length > 0 && (
          <fieldset key={name} className="min-w-0">
            <legend className="mb-2 text-[11px] font-semibold uppercase tracking-widest text-[var(--text-muted)]">{name}</legend>
            <div className="flex flex-wrap gap-1.5">
              {options.map(({ key, label, selected, toggle }) => (
                <button key={key} type="button" aria-pressed={selected} onClick={toggle}
                  className="min-h-9 max-w-full rounded-[10px] bg-[var(--surface-elevated)] px-3 py-2 text-xs font-medium wrap-anywhere aria-pressed:bg-[var(--accent)]/15 aria-pressed:inset-ring aria-pressed:inset-ring-[var(--accent)]">
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
      <Dialog.Close onClick={() => onChange(draft)} className="mt-3 h-11 shrink-0 rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)]">
        <span aria-live="polite">Show {count} {count === 1 ? "exercise" : "exercises"}</span>
      </Dialog.Close>
    </>
  );
}
