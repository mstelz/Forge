import { useEffect, useRef, type RefObject } from "react";

const GAP = 8;

/**
 * Keeps the active set on screen as the cursor moves. The window is the scroller,
 * and the sticky header and logging panel cover most of it, so the browser's own
 * scrollIntoView would happily leave the row hidden behind the panel.
 *
 * Moving on to another exercise puts that exercise at the top. Moving within an
 * exercise, or tapping a row, scrolls only if the row is hidden, so the list never
 * shifts under a finger.
 */
export function useFollowActiveSet(
  rootRef: RefObject<HTMLElement | null>,
  /** Identity of the active set; null while loading or once every set is done. */
  activeKey: string | null,
  exerciseKey: string | null,
) {
  const previousExercise = useRef<string | null>(null);
  const tapped = useRef(false);

  useEffect(() => {
    const wasTapped = tapped.current;
    tapped.current = false;
    if (!activeKey) return;
    const changedExercise = previousExercise.current !== null && previousExercise.current !== exerciseKey;
    previousExercise.current = exerciseKey;

    const root = rootRef.current;
    const row = root?.querySelector("[data-active-set]");
    const exercise = row?.closest("[data-exercise]");
    if (!root || !row || !exercise) return;

    const top = (root.querySelector("header")?.offsetHeight ?? 0) + GAP;
    const bottom = window.innerHeight - (root.querySelector<HTMLElement>("[data-set-panel]")?.offsetHeight ?? 0) - GAP;
    const rowRect = row.getBoundingClientRect();
    const rowVisible = rowRect.top >= top && rowRect.bottom <= bottom;
    if (rowVisible && (wasTapped || !changedExercise)) return;

    // Lead with the exercise name, unless its earlier sets would push the row out of view.
    const exerciseTop = exercise.getBoundingClientRect().top;
    const fits = rowRect.bottom - exerciseTop <= bottom - top;
    const delta = fits ? exerciseTop - top : (rowRect.top + rowRect.bottom - top - bottom) / 2;
    window.scrollBy({
      top: delta,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }, [rootRef, activeKey, exerciseKey]);

  /** Call when the user picks a different row themselves, before the cursor moves. */
  return () => { tapped.current = true; };
}
