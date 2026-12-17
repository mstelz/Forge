import { Link } from "react-router";
import type { Exercise, Equipment } from "../../../shared";

export const TYPE_LABEL: Record<Exercise["type"], { label: string; color: string }> = {
  strength: { label: "Strength", color: "text-amber-400 [[data-theme=light]_&]:text-amber-800" },
  cardio: { label: "Cardio", color: "text-teal-300 [[data-theme=light]_&]:text-teal-800" },
  mixed: { label: "Mixed", color: "text-violet-300 [[data-theme=light]_&]:text-violet-700" },
};

export const MUSCLE_LABEL: Record<string, string> = {
  chest: "Chest",
  back: "Back",
  quadriceps: "Quads",
  hamstrings: "Hamstrings",
  glutes: "Glutes",
  shoulders: "Shoulders",
  biceps: "Biceps",
  triceps: "Triceps",
  forearms: "Forearms",
  core: "Core",
  calves: "Calves",
  full_body: "Full body",
  conditioning: "Conditioning",
  other: "Other",
};

const DAY_MS = 24 * 60 * 60 * 1000;

function localDay(timestamp: number) {
  const date = new Date(timestamp);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
}

export const lastUsedLabel = (lastUsedAt: number | null, createdAt: number): string => {
  if (lastUsedAt == null) {
    const ageDays = (Date.now() - createdAt) / DAY_MS;
    return ageDays < 14 ? "NEW" : "NEVER";
  }
  const days = localDay(Date.now()) - localDay(lastUsedAt);
  if (days <= 0) return "TODAY";
  return `${days}D AGO`;
};

type Props = {
  exercise: Exercise;
  equipmentById: Map<string, Equipment>;
};

export function ExerciseRow({ exercise, equipmentById }: Props) {
  const type = TYPE_LABEL[exercise.type];
  const primary = exercise.primaryMuscles[0]
    ? MUSCLE_LABEL[exercise.primaryMuscles[0]] ?? exercise.primaryMuscles[0]
    : null;
  const equipmentName = exercise.equipmentIds
    .map((id) => equipmentById.get(id)?.name)
    .find((n): n is string => Boolean(n)) ?? null;
  const firstAlias = exercise.aliases[0] ?? null;
  const secondary = [primary, equipmentName, firstAlias]
    .filter((s): s is string => Boolean(s))
    .join(" · ");
  const usedLabel = lastUsedLabel(exercise.lastUsedAt, exercise.createdAt);

  const ariaLabel = [
    exercise.name,
    `${exercise.type} exercise`,
    secondary,
    usedLabel === "NEW" || usedLabel === "NEVER"
      ? usedLabel.toLowerCase()
      : `last used ${usedLabel.toLowerCase()}`,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <Link
      to={`/exercises/${exercise.id}`}
      aria-label={ariaLabel}
      className="flex items-center gap-3 rounded-[var(--radius-card)] bg-[var(--surface)] px-3 py-3 transition-colors hover:bg-[var(--surface-elevated)] focus:bg-[var(--surface-elevated)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[15px] font-semibold text-[var(--text)]">
          {exercise.name}
        </span>
        <span className="truncate text-xs text-[var(--text-muted)]">
          <span className={type.color}>{type.label}</span>
          {secondary && ` · ${secondary}`}
        </span>
      </span>
      <span className="shrink-0 text-[10px] font-medium uppercase tracking-wider text-[var(--text-subtle)] tabular">
        {usedLabel}
      </span>
    </Link>
  );
}
