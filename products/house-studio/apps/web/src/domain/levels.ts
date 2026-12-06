import { MIN_CEILING_HEIGHT, nextName, type LevelEntity } from "./schema";

/** Levels from the lowest up. */
export const sortLevels = (levels: readonly LevelEntity[]): LevelEntity[] =>
  [...levels].sort((a, b) => a.elevation - b.elevation || a.id.localeCompare(b.id));

/** The next level up from `id`, if any. */
export function levelAbove(levels: readonly LevelEntity[], id: string): LevelEntity | undefined {
  const sorted = sortLevels(levels);
  return sorted[sorted.findIndex((l) => l.id === id) + 1];
}

/** The next level down from `id`, if any. */
export function levelBelow(levels: readonly LevelEntity[], id: string): LevelEntity | undefined {
  const sorted = sortLevels(levels);
  const i = sorted.findIndex((l) => l.id === id);
  return i > 0 ? sorted[i - 1] : undefined;
}

/**
 * A new room's ceiling height on a level: up to the underside of the slab above, or the level's
 * own height less its slab on the top level.
 */
export function defaultCeilingHeight(levels: readonly LevelEntity[], id: string): number {
  const level = levels.find((l) => l.id === id);
  if (!level) return MIN_CEILING_HEIGHT;
  const above = levelAbove(levels, id);
  const top = above
    ? above.elevation - above.slabThickness
    : level.elevation + level.height - level.slabThickness;
  return Math.max(MIN_CEILING_HEIGHT, top - level.elevation);
}

/** Fields for a level added on top of the others: one floor-to-floor height above the top level, alike. */
export function nextLevelFields(levels: readonly LevelEntity[]): Omit<LevelEntity, "id" | "kind"> {
  const top = sortLevels(levels).at(-1);
  return {
    name: nextName(
      "Level",
      levels.map((l) => l.name),
    ),
    elevation: top ? top.elevation + top.height : 0,
    height: top?.height ?? 2900,
    slabThickness: top?.slabThickness ?? 200,
  };
}

/**
 * New elevations for the levels above `id` when its elevation or height changes, so the levels
 * stacked on it keep their spacing. Returns only levels that move (not `id` itself).
 */
export function restack(
  levels: readonly LevelEntity[],
  id: string,
  patch: Partial<Pick<LevelEntity, "elevation" | "height">>,
): Map<string, number> {
  const level = levels.find((l) => l.id === id);
  const moves = new Map<string, number>();
  if (!level) return moves;
  const top = (l: Pick<LevelEntity, "elevation" | "height">) => l.elevation + l.height;
  const delta = top({ ...level, ...patch }) - top(level);
  if (delta === 0) return moves;
  for (const other of levels) {
    if (other.id !== id && other.elevation > level.elevation) moves.set(other.id, other.elevation + delta);
  }
  return moves;
}
