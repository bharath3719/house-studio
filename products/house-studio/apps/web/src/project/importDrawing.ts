import { DxfError, parseDxf, type DxfDrawing } from "@keystone/file-io";
import { underlayName } from "../domain/underlays";
import { ImportError } from "./importPicture";

/** Drawings bigger than this are refused: a house plan is a few megabytes. */
export const DRAWING_MAX_BYTES = 100 * 1024 * 1024;

/** A CAD drawing ready to become an underlay (ADR 0011): the file as it is, and what it draws. */
export interface DrawingImport {
  name: string;
  bytes: Uint8Array;
  drawing: DxfDrawing;
}

/** Reads a DXF file. Throws {@link ImportError} with a message for the user. */
export function readDrawing(file: { name: string; bytes: Uint8Array }): DrawingImport {
  if (file.bytes.length > DRAWING_MAX_BYTES)
    throw new ImportError(
      `${file.name} is over 100 MB. Save a copy with just the floor plan and import that.`,
    );
  let drawing: DxfDrawing;
  try {
    drawing = parseDxf(file.bytes);
  } catch (error) {
    if (!(error instanceof DxfError)) throw error;
    throw new ImportError(
      error.reason === "binary"
        ? `${file.name} is a binary DXF. Save it as an ASCII DXF and import that.`
        : `${file.name} couldn't be read. ${error.message}`,
    );
  }
  if (!drawing.bounds || !drawing.paths.length)
    throw new ImportError(`${file.name} has nothing drawn in model space.`);
  return { name: underlayName(file.name), bytes: file.bytes, drawing };
}
