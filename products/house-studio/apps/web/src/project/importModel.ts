import { convertModel, ModelError, modelPositions, readGlb, type FlatModel } from "@keystone/engine-3d";
import type { ModelFormat as FileModelFormat } from "@keystone/file-io";
import {
  defaultUp,
  defaultUse,
  guessModelUnit,
  measureModel,
  modelName,
  type ModelMeasure,
} from "../domain/models";
import type { ModelFormat, ModelUp, ModelUse } from "../domain/schema";
import { ImportError } from "./importPicture";

/** Model files bigger than this are refused. */
export const MODEL_MAX_BYTES = 300 * 1024 * 1024;
/** Over this many triangles, a notice warns that a model will be slow. */
export const MODEL_SLOW_TRIANGLES = 300_000;

/** A model read and converted, ready to become a `Model` entity and its first piece (ADR 0012). */
export interface ModelImport {
  readonly name: string;
  readonly format: ModelFormat;
  /** The model as one GLB in its file's units and axes: the asset to keep. */
  readonly glb: Uint8Array;
  /** The GLB read back, flattened, for the 3D view. */
  readonly flat: FlatModel;
  readonly unit: number;
  /** Whether the unit was guessed from the model's size rather than read from the file. */
  readonly unitGuessed: boolean;
  readonly up: ModelUp;
  readonly measure: ModelMeasure;
  readonly use: ModelUse;
  readonly materials: readonly string[];
  readonly triangles: number;
  /** Files it refers to that weren't dropped or picked with it. */
  readonly missing: readonly string[];
}

/** The longest side of the box around corner positions (x, y, z each), in the file's units; 0 if none. */
function fileExtent(positions: readonly Float32Array[]): number {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of positions)
    for (let i = 0; i + 2 < p.length; i += 3)
      for (let k = 0; k < 3; k++) {
        const v = p[i + k]!;
        if (!Number.isFinite(v)) continue;
        if (v < min[k]!) min[k] = v;
        if (v > max[k]!) max[k] = v;
      }
  const extent = Math.max(max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!);
  return Number.isFinite(extent) ? extent : 0;
}

/**
 * Reads a model file with the files it refers to (`files`, which may include it), converts it to one GLB,
 * reads that back and measures it. Throws {@link ImportError} with a message for the user.
 */
export async function readModel(
  format: FileModelFormat,
  main: { name: string; bytes: Uint8Array },
  files: readonly { name: string; bytes: Uint8Array }[],
): Promise<ModelImport> {
  if (main.bytes.length > MODEL_MAX_BYTES)
    throw new ImportError(
      `${main.name} is over 300 MB. Simplify it or save a smaller copy, then import that.`,
    );
  try {
    const converted = await convertModel(format, main, files);
    const flat = await readGlb(converted.glb);
    const up = defaultUp(format);
    const positions = modelPositions(flat);
    const extent = fileExtent(positions);
    if (!(extent > 0)) throw new ImportError(`${main.name} has no surfaces to show.`);
    const { unit, guessed } = guessModelUnit(format, extent, converted.unitCentimetres);
    // Measured at its unit, so the box and outline are as precise in mm as the file is.
    const measure = measureModel(positions, up, unit);
    if (!measure) throw new ImportError(`${main.name} has no surfaces to show.`);
    return {
      name: modelName(main.name),
      format,
      glb: converted.glb,
      flat,
      unit,
      unitGuessed: guessed,
      up,
      measure,
      use: defaultUse(measure.bounds),
      materials: flat.materials.map((m) => m.name),
      triangles: converted.triangles,
      missing: converted.missing,
    };
  } catch (error) {
    if (error instanceof ImportError) throw error;
    if (error instanceof ModelError) throw new ImportError(error.message);
    throw error;
  }
}
