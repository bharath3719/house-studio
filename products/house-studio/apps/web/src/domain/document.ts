import { defaultCeilingHeight } from "./levels";
import { reconcileRooms } from "./rooms";
import { ensureProject, isLevel, isRoom, isWall, type HouseEntity } from "./schema";

/**
 * Makes a loaded document ready to edit: well-formed (see {@link ensureProject}) and with its rooms
 * matching its walls, so documents from before rooms (or edited elsewhere) get theirs.
 */
export function prepareDocument(entities: readonly HouseEntity[]): HouseEntity[] {
  let result = ensureProject(entities);
  const levels = result.filter(isLevel);
  const names = result.filter(isRoom).map((r) => r.name);
  const levelIds = new Set(levels.map((l) => l.id));
  for (const level of levels) {
    const walls = result.filter(isWall).filter((w) => w.level === level.id);
    const edits = reconcileRooms({
      level: level.id,
      before: walls,
      after: walls,
      rooms: result.filter(isRoom).filter((r) => r.level === level.id),
      names,
      ceilingHeight: defaultCeilingHeight(levels, level.id),
    });
    names.push(...edits.create.map((r) => r.name));
    const removed = new Set(edits.remove);
    result = [
      ...result
        .filter((e) => !removed.has(e.id))
        .map((e) => {
          const patch = edits.update.get(e.id);
          return patch && isRoom(e) ? { ...e, ...patch } : e;
        }),
      ...edits.create,
    ];
  }
  return result.filter((e) => !isRoom(e) || levelIds.has(e.level));
}
