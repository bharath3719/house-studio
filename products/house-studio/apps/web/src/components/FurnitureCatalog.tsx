import { Kbd, Panel } from "@keystone/ui";
import { useMemo, useState, type DragEvent } from "react";
import {
  FURNITURE_CATEGORIES,
  searchCatalog,
  type FurnitureCategory,
  type FurnitureItem,
} from "../domain/furnitureCatalog";
import { furniturePlanStrokes } from "../domain/furnitureModel";
import { FURNITURE_DRAG_TYPE } from "../editor/Editor";
import { useEditor } from "../editor/context";
import { useSignal } from "../lib/signal";
import { formatLength, type UnitSystem } from "../units";

/** "2200 × 950" in metric; feet and whole inches in imperial, which is near enough for a card. */
function footprintText(width: number, depth: number, units: UnitSystem): string {
  const inches = (mm: number) => formatLength(Math.round(mm / 25.4) * 25.4, units);
  return units === "metric"
    ? `${Math.round(width)} × ${Math.round(depth)}`
    : `${inches(width)} × ${inches(depth)}`;
}

/** An item's plan symbol at its default size, front down, fitted to a square. */
export function FurnitureThumb({ item, size = 56 }: { item: FurnitureItem; size?: number }) {
  const path = useMemo(() => {
    const strokes = furniturePlanStrokes(item.parts(item.size));
    return strokes
      .map(
        (s) =>
          s.points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(0)} ${(-y).toFixed(0)}`).join("") +
          (s.closed ? "Z" : ""),
      )
      .join("");
  }, [item]);
  const [w, d] = item.size;
  const span = Math.max(w, d) * 1.08;
  return (
    <svg
      className="furniture-thumb"
      width={size}
      height={size}
      viewBox={`${-span / 2} ${-span / 2} ${span} ${span}`}
      aria-hidden
    >
      <path d={path} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/**
 * The furniture tool's catalog: search, categories, and a card per item with its plan symbol. Clicking
 * a card chooses it for the tool; dragging one onto a view places it where it's dropped.
 */
export function FurnitureCatalog() {
  const editor = useEditor();
  const settings = useSignal(editor.furnitureSettings);
  const [query, setQuery] = useState("");
  const units = editor.units;
  const items = searchCatalog(query, settings.category);
  const onDragStart = (e: DragEvent<HTMLButtonElement>, item: FurnitureItem) => {
    e.dataTransfer.setData(FURNITURE_DRAG_TYPE, item.id);
    e.dataTransfer.setData("text/plain", item.name);
    e.dataTransfer.effectAllowed = "copy";
    editor.beginFurnitureDrag(item.id);
  };
  const pickCategory = (category: FurnitureCategory | null) => editor.setFurnitureSettings({ category });
  return (
    <>
      <Panel title="Furniture">
        <div className="furniture-catalog" data-testid="furniture-catalog">
          <span className="ui-input">
            <input
              type="search"
              placeholder="Search furniture"
              aria-label="Search furniture"
              data-testid="furniture-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && query) {
                  e.stopPropagation();
                  setQuery("");
                }
              }}
            />
          </span>
          <div className="furniture-catalog__categories" role="radiogroup" aria-label="Category">
            {[{ id: null, name: "All" } as const, ...FURNITURE_CATEGORIES].map((c) => (
              <button
                key={c.id ?? "all"}
                type="button"
                role="radio"
                aria-checked={settings.category === c.id}
                className="furniture-catalog__category"
                data-testid={`furniture-category-${c.id ?? "all"}`}
                onClick={() => pickCategory(c.id)}
              >
                {c.name}
              </button>
            ))}
          </div>
          {items.length ? (
            <ul className="furniture-catalog__items">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    draggable
                    className="furniture-card"
                    aria-pressed={settings.item === item.id}
                    data-testid={`furniture-item-${item.id}`}
                    title={`${item.name}: click, then click in the view, or drag it there`}
                    onClick={(e) => {
                      editor.setFurnitureSettings({ item: item.id });
                      e.currentTarget.blur();
                    }}
                    onDragStart={(e) => onDragStart(e, item)}
                    onDragEnd={() => editor.furnitureDragLeave()}
                  >
                    <FurnitureThumb item={item} />
                    <span className="furniture-card__name">{item.name}</span>
                    <span className="furniture-card__size">
                      {footprintText(item.size[0], item.size[1], units)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="inspector__text" data-testid="furniture-empty">
              Nothing matches “{query.trim()}”.
            </p>
          )}
        </div>
      </Panel>
      <Panel title="Placing furniture">
        <ul className="shortcuts">
          <li>Click in the view to place the chosen piece, or drag a card onto the view</li>
          <li>Near a wall a piece stands with its back to it; near two it goes into the corner</li>
          <li>
            <Kbd>Space</Kbd> turns it a quarter, <Kbd>Alt</Kbd> places it freely
          </li>
          <li>
            <Kbd>Esc</Kbd> finishes; select a piece to change its size and finishes
          </li>
        </ul>
      </Panel>
    </>
  );
}
