import { Button, Field, Icon, Segmented, Select, type IconName } from "@keystone/ui";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { useEditor } from "../editor/context";
import {
  RENDER_SIZES,
  renderSize,
  type ExportFormat,
  type ExportSettings,
  type RenderSizeId,
} from "../editor/exports";
import { defaultPaper, PAPERS, SCALES, scaleLabel, type PaperId } from "../editor/planSheet";
import { useSignal } from "../lib/signal";

const FORMATS: readonly { id: ExportFormat; icon: IconName; title: string; detail: string }[] = [
  {
    id: "pdf",
    icon: "layers",
    title: "Floor plan (PDF)",
    detail: "Every level to scale, with rooms and dimensions",
  },
  { id: "png", icon: "image", title: "Picture (PNG)", detail: "The 3D view as you see it" },
  { id: "glb", icon: "cube", title: "3D model (glTF)", detail: "Blender, Twinmotion, Lumion, the web" },
  { id: "obj", icon: "cube", title: "3D model (OBJ)", detail: "SketchUp, Rhino, 3ds Max" },
];

const LEVEL_OPTIONS = [
  { value: "all", label: "All levels" },
  { value: "active", label: "This level" },
] as const;

/** Exports (ADR 0013): picks a format and its few choices, each with a default, then saves the file. */
export function ExportDialog() {
  const editor = useEditor();
  const open = useSignal(editor.exportDialog);
  return open ? <ExportDialogBox /> : null;
}

function ExportDialogBox() {
  const editor = useEditor();
  const settings = useSignal(editor.exportSettings);
  const exporting = useSignal(editor.exporting);
  const button = useRef<HTMLButtonElement>(null);
  const format = settings.format;

  useEffect(() => {
    button.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      editor.closeExport();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editor]);

  const run = async () => {
    if (await editor.exportFile(format)) editor.closeExport();
  };

  return (
    <div className="export-dialog" data-testid="export-dialog" onClick={() => editor.closeExport()}>
      <div
        className="export-dialog__box"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-dialog-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="export-dialog-title" className="export-dialog__title">
          Export
        </h2>
        <div className="export-dialog__body">
          <div className="export-dialog__formats" role="radiogroup" aria-label="Format">
            {FORMATS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={f.id === format}
                className={`export-format${f.id === format ? " is-active" : ""}`}
                data-testid={`export-format-${f.id}`}
                onClick={() => editor.updateExportSettings({ format: f.id })}
              >
                <Icon name={f.icon} size={20} />
                <span className="export-format__text">
                  <span className="export-format__title">{f.title}</span>
                  <span className="export-format__detail">{f.detail}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="export-dialog__options">
            {format === "pdf" ? <PlanOptions settings={settings} /> : null}
            {format === "png" ? <RenderOptions settings={settings} /> : null}
            {format === "glb" || format === "obj" ? (
              <ModelOptions settings={settings} format={format} />
            ) : null}
          </div>
        </div>
        <div className="export-dialog__actions">
          <Button onClick={() => editor.closeExport()}>Cancel</Button>
          <Button
            ref={button}
            variant="primary"
            data-testid="export-run"
            disabled={exporting}
            onClick={() => void run()}
          >
            {exporting ? "Exporting…" : "Export"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function Check({
  label,
  checked,
  onChange,
  testId,
  disabled,
  title,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  testId: string;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <label className="export-dialog__check" title={title}>
      <input
        type="checkbox"
        data-testid={testId}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
      {label}
    </label>
  );
}

function Summary({ children, tone }: { children: ReactNode; tone?: "warning" }) {
  return (
    <p className={`export-dialog__summary${tone ? ` is-${tone}` : ""}`} data-testid="export-summary">
      {children}
    </p>
  );
}

function PlanOptions({ settings }: { settings: ExportSettings }) {
  const editor = useEditor();
  const units = editor.units;
  const p = settings.plan;
  const set = (change: Partial<ExportSettings["plan"]>) =>
    editor.updateExportSettings({ plan: { ...p, ...change } });
  const paper = p.paper ?? defaultPaper(units);
  const papers = PAPERS.map((x) => ({
    value: x.id,
    label: x.label,
    group: x.system === "metric" ? "ISO" : "US",
  }));
  const scales = [
    { value: "auto", label: "Largest that fits" },
    ...SCALES[units].map((n) => ({ value: String(n), label: scaleLabel(n, units) })),
  ];
  const sheets = useMemo(() => editor.planSheets(p), [editor, p]);
  return (
    <>
      <Field label="Paper">
        {(id) => (
          <Select<PaperId>
            id={id}
            testId="export-paper"
            value={paper}
            options={papers}
            onChange={(v) => set({ paper: v })}
          />
        )}
      </Field>
      <Field label="Orientation">
        {() => (
          <Segmented
            label="Orientation"
            value={p.orientation}
            options={[
              { value: "auto", label: "Auto" },
              { value: "portrait", label: "Portrait" },
              { value: "landscape", label: "Landscape" },
            ]}
            onChange={(orientation) => set({ orientation })}
          />
        )}
      </Field>
      <Field label="Scale">
        {(id) => (
          <Select
            id={id}
            testId="export-scale"
            value={String(p.scale)}
            options={scales}
            onChange={(v) => set({ scale: v === "auto" ? "auto" : Number(v) })}
          />
        )}
      </Field>
      <Field label="Levels">
        {() => (
          <Segmented
            label="Levels"
            value={p.levels}
            options={LEVEL_OPTIONS}
            onChange={(levels) => set({ levels })}
          />
        )}
      </Field>
      <div className="export-dialog__checks">
        <Check
          label="Room names"
          testId="export-rooms"
          checked={p.rooms}
          onChange={(rooms) => set({ rooms })}
        />
        <Check
          label="Dimensions"
          testId="export-dimensions"
          checked={p.dimensions}
          onChange={(dimensions) => set({ dimensions })}
        />
        <Check
          label="Furniture"
          testId="export-plan-furniture"
          checked={p.furniture}
          onChange={(furniture) => set({ furniture })}
        />
        <Check
          label="Roof outline"
          testId="export-plan-roofs"
          checked={p.roofs}
          onChange={(roofs) => set({ roofs })}
        />
      </div>
      {sheets ? (
        <Summary tone={sheets.fits ? undefined : "warning"}>
          {sheets.pages.length === 1 ? "1 page" : `${sheets.pages.length} pages`}, {sheets.paper.label}{" "}
          {sheets.landscape ? "landscape" : "portrait"} at {scaleLabel(sheets.scale, units)}
          {sheets.fits ? "" : ": the plan runs off the paper"}
        </Summary>
      ) : (
        <Summary tone="warning">There's no plan to export yet.</Summary>
      )}
    </>
  );
}

function RenderOptions({ settings }: { settings: ExportSettings }) {
  const editor = useEditor();
  const state = useSignal(editor.state);
  const r = settings.render;
  const set = (change: Partial<ExportSettings["render"]>) =>
    editor.updateExportSettings({ render: { ...r, ...change } });
  const canvas = editor.viewport.canvas;
  const size = renderSize(r.size, { width: canvas.clientWidth, height: canvas.clientHeight });
  const sunlit = state.sunlight;
  return (
    <>
      <Field label="Size">
        {(id) => (
          <Select<RenderSizeId>
            id={id}
            testId="export-size"
            value={r.size}
            options={RENDER_SIZES.map((s) => ({ value: s.id, label: s.label }))}
            onChange={(v) => set({ size: v })}
          />
        )}
      </Field>
      <div className="export-dialog__checks">
        <Check label="Edges" testId="export-edges" checked={r.edges} onChange={(edges) => set({ edges })} />
        <Check
          label="See-through background"
          testId="export-transparent"
          checked={r.transparent && !sunlit}
          disabled={sunlit}
          title={sunlit ? "With the sun on, the sky is the background" : undefined}
          onChange={(transparent) => set({ transparent })}
        />
      </div>
      <Summary>
        {size.width} × {size.height} px from the 3D view&apos;s camera,{" "}
        {sunlit ? "in the sun" : "in the studio light"}
      </Summary>
    </>
  );
}

function ModelOptions({ settings, format }: { settings: ExportSettings; format: "glb" | "obj" }) {
  const editor = useEditor();
  const m = settings.model;
  const set = (change: Partial<ExportSettings["model"]>) =>
    editor.updateExportSettings({ model: { ...m, ...change } });
  return (
    <>
      <Field label="Levels">
        {() => (
          <Segmented
            label="Levels"
            value={m.levels}
            options={LEVEL_OPTIONS}
            onChange={(levels) => set({ levels })}
          />
        )}
      </Field>
      {format === "obj" ? (
        <Field label="Up">
          {() => (
            <Segmented
              label="Up axis"
              testId="export-up"
              value={m.up}
              options={[
                { value: "y", label: "Y up", title: "Blender, 3ds Max, Twinmotion, Lumion" },
                { value: "z", label: "Z up", title: "SketchUp, Rhino, CAD" },
              ]}
              onChange={(up) => set({ up })}
            />
          )}
        </Field>
      ) : null}
      <div className="export-dialog__checks">
        <Check label="Roofs" testId="export-roofs" checked={m.roofs} onChange={(roofs) => set({ roofs })} />
        <Check
          label="Furniture"
          testId="export-model-furniture"
          checked={m.furniture}
          onChange={(furniture) => set({ furniture })}
        />
        {format === "glb" ? (
          <Check
            label="Lights"
            testId="export-lights"
            checked={m.lights}
            onChange={(lights) => set({ lights })}
          />
        ) : null}
      </div>
      <Summary>
        {format === "glb"
          ? "One .glb file in metres, y up, with materials, textures to scale and named parts"
          : `A .zip of the OBJ, its MTL and textures, in metres, ${m.up} up`}
      </Summary>
    </>
  );
}
