import { Fragment, useState } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Ellipsis } from "lucide-react";
import type { LiveStructure } from "../../../lib/session/cursor";
import { removeBlock, removeExerciseFromSuperset, reorderBlocks, ungroup } from "./exercise-ops";
import { addSetToBlock, removeSetFromBlock } from "./set-ops";
import { addRoundToSuperset, removeRoundFromSuperset } from "./round-ops";

type Props = {
  draft: LiveStructure;
  index: number;
  names: Map<string, string>;
  counts: Map<string, number>;
  change: (next: LiveStructure) => void;
  group: () => void;
  swap: (item: number) => void;
};

const action = "min-h-10 flex-1 rounded-lg bg-[var(--surface-elevated)] px-2 text-xs font-medium disabled:opacity-40";

export function BlockCard({ draft, index, names, counts, change, group, swap }: Props) {
  const block = draft.blocks[index]!;
  const [menu, setMenu] = useState<number | "move" | null>(null);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: block.id });
  const grouped = block.type === "superset";
  const letter = String.fromCharCode(65 + index);
  const rounds = block.roundCount ?? block.items[0]?.setCount ?? 1;
  const handle = (
    <button ref={setActivatorNodeRef} {...attributes} {...listeners}
      aria-label={`Reorder ${letter}`} aria-expanded={menu === "move"}
      onClick={() => setMenu(menu === "move" ? null : "move")}
      className="grid size-11 shrink-0 touch-none cursor-grab place-items-center text-[var(--text-muted)]">
      <GripVertical size={19} />
    </button>
  );
  const stepper = (count: number, add: () => void, subtract: () => void) => (
    <div className="flex items-center gap-2 text-xs">
      <button className={action} disabled={count <= 1} aria-label={grouped ? "Remove last round" : "Remove last set"} onClick={subtract}>−</button>
      {count} {grouped ? "round" : "set"}{count !== 1 && "s"}
      <button className={action} aria-label={grouped ? "Add round" : "Add set"} onClick={add}>+</button>
    </div>
  );

  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.35 : 1 }}
      className={`rounded-[var(--radius-card)] bg-[var(--surface)] pr-3 ${grouped ? "border-l-[3px] border-[var(--accent)]" : ""}`}>
      {grouped && (
        <div className="flex items-center py-1">
          {handle}
          <strong className="mr-auto text-xs uppercase tracking-wider text-[var(--accent)]">{letter} · Superset</strong>
          {stepper(rounds, () => change(addRoundToSuperset(draft, index)),
            () => change(removeRoundFromSuperset(draft, index).newStructure))}
        </div>
      )}
      {block.items.map((item, i) => {
        const name = names.get(item.exerciseId) ?? "Exercise";
        const logged = counts.get(item.performedExerciseId) ?? 0;
        return (
          <Fragment key={item.performedExerciseId}>
            <div className={grouped ? "ml-3 flex border-t border-[var(--border)]" : "flex items-center"}>
              {!grouped && handle}
              <button className="flex min-h-16 min-w-0 flex-1 items-center gap-3 text-left"
                aria-label={`Edit ${name}`} aria-expanded={menu === i} onClick={() => setMenu(menu === i ? null : i)}>
                <span className="text-xs font-bold text-[var(--accent)]">{letter}{grouped && i + 1}</span>
                <span className="min-w-0 flex-1 text-[15px] font-semibold wrap-anywhere">
                  {name}
                  <span className="block text-xs font-normal text-[var(--text-muted)]">
                    {item.setCount} {item.setCount === 1 ? "set" : "sets"}{logged > 0 && ` · ${logged} logged`}
                  </span>
                </span>
                <Ellipsis size={18} className="text-[var(--text-muted)]" />
              </button>
            </div>
            {menu === i && (
              <div className="ml-3 grid gap-1.5 pb-3">
                {!grouped && stepper(item.setCount, () => change(addSetToBlock(draft, index)),
                  () => change(removeSetFromBlock(draft, index, item.setCount - 1).newStructure))}
                <button className={action} onClick={() => { setMenu(null); swap(i); }}>Swap exercise</button>
                {grouped
                  ? <button className={action} onClick={() => change(ungroup(draft, index, i))}>Move out of superset</button>
                  : <button className={action} onClick={() => { setMenu(null); group(); }}>Create superset with…</button>}
                <button className={action + " text-[var(--danger)]"} onClick={() => {
                  setMenu(null);
                  change(grouped && block.items.length > 1
                    ? removeExerciseFromSuperset(draft, index, i).newStructure
                    : removeBlock(draft, index).newStructure);
                }}>Remove from workout</button>
              </div>
            )}
          </Fragment>
        );
      })}
      {grouped && <div className="ml-3 flex gap-2 border-t border-[var(--border)] py-2">
        <button className={action + " text-[var(--accent)]"} onClick={group}>＋ Add to superset</button>
        <button className={action} onClick={() => change(ungroup(draft, index))}>Ungroup all</button>
      </div>}
      {menu === "move" && <div className="ml-3 flex gap-2 pb-3">
        <button className={action} disabled={!index} onClick={() => change(reorderBlocks(draft, index, index - 1))}>↑ Move up</button>
        <button className={action} disabled={index === draft.blocks.length - 1} onClick={() => change(reorderBlocks(draft, index, index + 1))}>↓ Move down</button>
      </div>}
    </div>
  );
}
