import { Button } from "@keystone/ui";
import { useEffect, useRef, useState } from "react";
import { useEditor } from "../editor/context";
import { useSignal } from "../lib/signal";
import type { PagePick } from "../project/importPicture";

/** Pages past this many get a numbered button without a thumbnail, so a long PDF opens quickly. */
const MAX_THUMBNAILS = 24;

/** Asks which page of a PDF with several to import as an underlay, while the editor waits on `pagePick`. */
export function PagePicker() {
  const editor = useEditor();
  const pick = useSignal(editor.pagePick);
  return pick ? <PagePickerDialog key={pick.fileName} pick={pick} /> : null;
}

function PagePickerDialog({ pick }: { pick: PagePick }) {
  const [thumbs, setThumbs] = useState<readonly (string | undefined)[]>([]);
  const first = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let cancelled = false;
    const urls: string[] = [];
    void (async () => {
      for (let page = 1; page <= Math.min(pick.pageCount, MAX_THUMBNAILS); page++) {
        const url = await pick.thumbnail(page).catch(() => undefined);
        if (!url) continue;
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        urls.push(url);
        setThumbs((t) => Object.assign([...t], { [page - 1]: url }));
      }
    })();
    return () => {
      cancelled = true;
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [pick]);

  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      pick.choose(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [pick]);

  const pages = Array.from({ length: pick.pageCount }, (_, i) => i + 1);
  return (
    <div className="page-picker" data-testid="page-picker" onClick={() => pick.choose(null)}>
      <div
        className="page-picker__box"
        role="dialog"
        aria-modal="true"
        aria-labelledby="page-picker-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="page-picker-title" className="page-picker__title">
          Which page of {pick.fileName} has the plan?
        </h2>
        <div className="page-picker__grid">
          {pages.map((page) => (
            <button
              key={page}
              ref={page === 1 ? first : undefined}
              type="button"
              className="page-picker__page"
              data-testid="page-choice"
              onClick={() => pick.choose(page)}
            >
              <span className="page-picker__thumb">
                {thumbs[page - 1] ? <img src={thumbs[page - 1]} alt="" /> : null}
              </span>
              Page {page}
            </button>
          ))}
        </div>
        <div className="page-picker__actions">
          <Button onClick={() => pick.choose(null)}>Cancel</Button>
        </div>
      </div>
    </div>
  );
}
