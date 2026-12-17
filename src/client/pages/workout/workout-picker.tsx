import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronLeft } from "lucide-react";
import { exercisePickerData } from "../../db/queries";
import { useEquipment } from "../../hooks/use-equipment";
import { useSettingsContext } from "../../contexts/settings-context";
import { summarizeSets } from "../../lib/session/last-time";
import { LibraryFilters, emptyFilters } from "../exercises/library-filters";
import { lastUsedLabel, MUSCLE_LABEL, TYPE_LABEL } from "../exercises/row";
import { useFilteredExercises } from "../exercises/use-filtered-exercises";
import type { Selection } from "./edit-structure/exercise-ops";

type Picked = Selection & { name: string };
type Props = {
  title?: string;
  existing?: Picked[];
  replace?: boolean;
  onClose: () => void;
  onAdd: (items: Selection[]) => void | Promise<void>;
};

export function WorkoutPicker({ title = "Add exercises", existing, replace, onClose, onAdd }: Props) {
  const data = useLiveQuery(exercisePickerData);
  const { data: equipment = [] } = useEquipment();
  const settings = useSettingsContext();
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState(emptyFilters);
  const [sort, setSort] = useState("recent");
  const [picked, setPicked] = useState<Picked[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const filtered = useFilteredExercises(data?.exercises, { search, ...filters });
  const frequency = (id: string) => data?.history.get(id)?.sessions.size ?? 0;
  const rows = sort === "recent" ? filtered : [...filtered].sort((a, b) =>
    sort === "name" ? a.name.localeCompare(b.name) : frequency(b.id) - frequency(a.id),
  );
  const remove = (item: Picked) => setPicked(picked.filter(p => p !== item));
  const adjust = (item: Picked, delta: number) => setPicked(picked.map(p =>
    p === item ? { ...p, setCount: p.setCount + delta } : p,
  ));

  async function save() {
    setSaving(true);
    try {
      await onAdd(picked);
    } catch {
      setSaving(false);
      setError(true);
    }
  }

  const current = existing?.filter(item => rows.some(ex => ex.id === item.id));
  return (
    <Dialog.Root open onOpenChange={open => { if (!open && !saving) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Content aria-describedby={undefined} className="fixed inset-0 z-50 flex flex-col bg-[var(--bg)] text-[var(--text)] pt-[env(safe-area-inset-top)]">
          <header className="flex items-center justify-between px-4 py-2">
            <Dialog.Close disabled={saving} aria-label="Cancel" className="size-11"><ChevronLeft size={20} /></Dialog.Close>
            <Dialog.Title className="text-xs font-semibold uppercase tracking-[0.18em]">{title}</Dialog.Title>
            <button className="h-11 text-sm text-[var(--accent)]" onClick={() => setPicked([])}>Clear</button>
          </header>
          <LibraryFilters search={search} onSearch={setSearch} filters={filters}
            onChange={setFilters} exercises={data?.exercises} equipment={equipment} />
          <div className="flex items-center justify-between px-4 pb-2 text-xs text-[var(--text-muted)]">
            <span>{rows.length} {rows.length === 1 ? "exercise" : "exercises"}</span>
            <select aria-label="Sort exercises" className="bg-[var(--bg)] py-2 text-[var(--text)]"
              value={sort} onChange={e => setSort(e.target.value)}>
              <option value="recent">Recently used</option>
              <option value="most">Most used</option>
              <option value="name">Name A–Z</option>
            </select>
          </div>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 pb-3">
            {existing && <p className="text-xs text-[var(--text-muted)]">Rounds match the longest exercise. Shorter plans get blank sets.</p>}
            {!!current?.length && <>
              <h3 className="text-xs font-semibold">Move from this workout</h3>
              {current.map(choice => {
                const item = picked.find(p => p.blockId === choice.blockId);
                return <button key={choice.blockId} aria-pressed={!!item}
                  className="block w-full rounded-xl bg-[var(--surface)] p-3 text-left text-sm aria-pressed:inset-ring aria-pressed:inset-ring-[var(--accent)]"
                  onClick={() => item ? remove(item) : setPicked([...picked, choice])}>
                  {item && `${picked.indexOf(item) + 1}. `}{choice.name} · {choice.setCount} sets
                </button>;
              })}
              <h3 className="pt-2 text-xs font-semibold">Add from library</h3>
            </>}
            {data && !rows.length && <p className="text-center text-sm">No matches</p>}
            {rows.map(ex => {
              const index = picked.findIndex(p => !p.blockId && p.id === ex.id);
              const item = picked[index];
              const type = TYPE_LABEL[ex.type];
              const gear = equipment.find(eq => ex.equipmentIds.includes(eq.id));
              const detail = [MUSCLE_LABEL[ex.primaryMuscles[0] ?? ""], gear?.name].filter(Boolean).join(" · ");
              const history = data?.history.get(ex.id);
              const prior = item && history && summarizeSets([...history.logs].sort((a, b) => a.order - b.order), settings);
              const choice = { id: ex.id, name: ex.name, setCount: ex.type === "cardio" ? 1 : 3 };
              return (
                <div key={ex.id} className={`rounded-[var(--radius-card)] ${item ? "bg-[var(--accent)]/10 inset-ring inset-ring-[var(--accent)]/60" : "bg-[var(--surface)]"}`}>
                  <button aria-label={`${ex.name} ${detail}`.trim()} aria-pressed={!!item}
                    className="flex w-full items-center gap-3 p-3 text-left"
                    onClick={() => item ? remove(item) : setPicked(replace ? [choice] : [...picked, choice])}>
                    <span className={`grid size-5 shrink-0 place-items-center rounded-full text-xs font-bold ${item ? "bg-[var(--accent)] text-[var(--accent-fg)]" : "border border-[var(--text-subtle)]"}`}>
                      {item && index + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-semibold wrap-anywhere">{ex.name}</span>
                      <span className="block truncate text-xs text-[var(--text-muted)]">
                        <span className={type.color}>{type.label}</span>{detail && ` · ${detail}`}
                      </span>
                    </span>
                    <span className="text-[10px] uppercase text-[var(--text-muted)]">
                      {sort === "most" ? `${frequency(ex.id)}×` : lastUsedLabel(ex.lastUsedAt, ex.createdAt)}
                    </span>
                  </button>
                  {item && (prior || (!existing && !replace)) && (
                    <div className="mx-3 flex flex-wrap items-center justify-between gap-1 border-t border-[var(--border)] py-1 text-xs">
                      {prior && <span className="text-[var(--text-muted)]">Last time · {prior}</span>}
                      {!existing && !replace && <div className="ml-auto flex items-center">
                        <button className="size-9 text-lg" aria-label={`Fewer sets for ${ex.name}`} disabled={item.setCount <= 1} onClick={() => adjust(item, -1)}>−</button>
                        {item.setCount} {item.setCount === 1 ? "set" : "sets"}
                        <button className="size-9 text-lg" aria-label={`More sets for ${ex.name}`} disabled={item.setCount >= 20} onClick={() => adjust(item, 1)}>+</button>
                      </div>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <footer className="space-y-2 border-t border-[var(--border)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {error && <p role="alert">Couldn’t save exercises. Reopen the picker and try again.</p>}
            {!!picked.length && <div className="flex gap-2 overflow-x-auto">
              {picked.map(item => <button key={item.blockId ?? item.id} onClick={() => remove(item)}
                aria-label={`Deselect ${item.name}`} className="shrink-0 rounded-lg bg-[var(--accent)]/15 px-3 py-2 text-xs">{item.name} ×</button>)}
            </div>}
            <button disabled={!picked.length || saving} onClick={save}
              className="h-11 w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50">
              {saving ? "Adding…" : existing || replace ? title : picked.length ? `Add ${picked.length} ${picked.length === 1 ? "exercise" : "exercises"}` : "Select exercises"}
            </button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
