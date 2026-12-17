import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { DndContext, DragOverlay, PointerSensor, KeyboardSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useExercises } from "../../../hooks/use-exercises";
import type { LiveStructure } from "../../../lib/session/cursor";
import type { Session, SessionSetLog } from "../../../../shared";
import { saveWorkoutStructure } from "../../../db/mutations";
import { WorkoutPicker } from "../workout-picker";
import { appendExercises, reorderBlocks, swapExercise, groupExercises } from "./exercise-ops";
import { BlockCard } from "./block-card";

type Props = {
  onClose: () => void;
  onSaved: () => void;
  session: Session;
  logs: SessionSetLog[];
};

type Picker = { kind: "add" } | { kind: "group"; index: number } | { kind: "swap"; index: number; item: number };

export function EditStructureSheet({ onClose, onSaved, session, logs }: Props) {
  const [original] = useState(session);
  const [history, setHistory] = useState<LiveStructure[]>(() => [JSON.parse(original.liveStructure)]);
  const draft = history[history.length - 1]!;
  const [picker, setPicker] = useState<Picker | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const { data } = useExercises();
  const names = new Map(data?.map(ex => [ex.id, ex.name]));
  const counts = new Map<string, number>();
  for (const log of logs) {
    if (log.status === "logged") counts.set(log.performedExerciseId, (counts.get(log.performedExerciseId) ?? 0) + 1);
  }
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const active = draft.blocks.find(b => b.id === activeId);
  const change = (next: LiveStructure) => setHistory([...history, next]);

  async function save() {
    setSaving(true);
    try {
      await saveWorkoutStructure(original, draft);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save changes.");
      setSaving(false);
    }
  }

  return (
    <Dialog.Root open onOpenChange={open => { if (!open && !saving) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60" />
        <Dialog.Content aria-describedby={undefined} onPointerDownOutside={e => e.preventDefault()}
          className="fixed inset-x-0 bottom-0 z-50 mx-auto flex h-[90dvh] max-w-lg flex-col rounded-t-2xl bg-[var(--bg)] text-[var(--text)]">
          <header className="flex items-center justify-between border-b border-[var(--border)] px-4 py-2 text-sm">
            <Dialog.Close className="h-11" disabled={saving}>Cancel</Dialog.Close>
            <Dialog.Title className="text-base font-semibold">Edit workout</Dialog.Title>
            <button disabled={history.length === 1 || saving} className="h-11 text-[var(--accent)] disabled:opacity-40"
              onClick={() => setHistory(history.slice(0, -1))}>Undo</button>
          </header>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4" inert={saving}>
            <p className="text-xs text-[var(--text-muted)]">Drag the six dots or tap them to move. Tap an exercise to edit it.</p>
            <DndContext sensors={sensors} collisionDetection={closestCenter}
              onDragStart={event => setActiveId(String(event.active.id))}
              onDragCancel={() => setActiveId(null)}
              onDragEnd={({ active, over }) => {
                setActiveId(null);
                if (!over || active.id === over.id) return;
                const from = draft.blocks.findIndex(b => b.id === active.id);
                const to = draft.blocks.findIndex(b => b.id === over.id);
                if (from >= 0 && to >= 0) change(reorderBlocks(draft, from, to));
              }}>
              <SortableContext items={draft.blocks.map(b => b.id)} strategy={verticalListSortingStrategy}>
                {draft.blocks.map((block, index) => (
                  <BlockCard key={block.id} draft={draft} index={index} names={names} counts={counts} change={change}
                    group={() => setPicker({ kind: "group", index })}
                    swap={item => setPicker({ kind: "swap", index, item })} />
                ))}
              </SortableContext>
              <DragOverlay>
                {active && <div data-testid="drag-preview" className="rounded-xl border border-[var(--accent)] bg-[var(--surface)] p-4 text-sm">
                  {active.items.map(item => names.get(item.exerciseId)).join(" + ")}
                </div>}
              </DragOverlay>
            </DndContext>
            <button onClick={() => setPicker({ kind: "add" })}
              className="w-full rounded-xl border border-dashed border-[var(--border)] py-3 text-sm">＋ Add exercises</button>
          </div>
          <footer className="px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {error && <p role="alert" className="mb-2 text-sm">{error}</p>}
            <button onClick={save} disabled={saving} className="h-11 w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)]">
              {saving ? "Saving…" : "Save changes"}
            </button>
          </footer>
          {picker && (
            <WorkoutPicker
              title={picker.kind === "swap" ? "Replace exercise" : picker.kind === "add" ? "Add exercises"
                : draft.blocks[picker.index]?.type === "single" ? "Create superset" : "Add to superset"}
              replace={picker.kind === "swap"}
              existing={picker.kind === "group" ? draft.blocks.flatMap((b, i) => {
                const item = b.items[0];
                return i !== picker.index && b.type === "single" && b.items.length === 1 && item
                  ? [{ id: item.exerciseId, blockId: b.id, setCount: item.setCount, name: names.get(item.exerciseId) ?? "Exercise" }]
                  : [];
              }) : undefined}
              onClose={() => setPicker(null)}
              onAdd={items => {
                if (picker.kind === "add") change(appendExercises(draft, items));
                if (picker.kind === "group") change(groupExercises(draft, picker.index, items));
                if (picker.kind === "swap") change(swapExercise(draft, picker.index, picker.item, items[0]!.id));
                setPicker(null);
              }}
            />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
