import { createContext, useContext } from "react";
import type { Editor } from "./Editor";

export const EditorContext = createContext<Editor | null>(null);

export function useEditor(): Editor {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("useEditor must be used inside an EditorContext provider");
  return editor;
}
