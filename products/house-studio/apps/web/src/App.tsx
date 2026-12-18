import { AppShell } from "@keystone/ui";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Inspector } from "./components/Inspector";
import { CrashScreen } from "./components/CrashScreen";
import { ExportDialog } from "./components/ExportDialog";
import { HelpDialog } from "./components/HelpDialog";
import { PagePicker } from "./components/PagePicker";
import { PlanCanvas } from "./components/PlanCanvas";
import { StatusLine } from "./components/StatusLine";
import { ToolRail } from "./components/ToolRail";
import { Brand, TopBar } from "./components/TopBar";
import { ViewOverlays, ViewportOverlays } from "./components/ViewportOverlays";
import { EditorContext } from "./editor/context";
import { Editor, ProjectStartError } from "./editor/Editor";
import { isUnderlay } from "./domain/schema";
import { loadViewMode, type ViewMode } from "./editor/views";
import { loadWelcomed } from "./onboarding/prefs";
import { appTelemetry, lastCrash, sessionStart, setCrashContext } from "./telemetry";
import type { CrashReport } from "@keystone/telemetry";

const noSubscription = () => () => {};

/** The editor's view mode; before the editor exists, the saved preference, so the first frame has the right panes. */
function useViewMode(editor: Editor | null, initial: ViewMode): ViewMode {
  return useSyncExternalStore(editor ? editor.state.subscribe : noSubscription, () =>
    editor ? editor.state.get().viewMode : initial,
  );
}

export function App() {
  const sceneRef = useRef<HTMLDivElement>(null);
  const planRef = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  /** The renderer started but the project saved in the browser couldn't be shown (ADR 0014). */
  const [projectFailure, setProjectFailure] = useState<{ report: CrashReport | null } | null>(null);
  const [initialMode] = useState(loadViewMode);
  const mode = useViewMode(editor, initialMode);

  useEffect(() => {
    const sceneHost = sceneRef.current;
    const planHost = planRef.current;
    if (!sceneHost || !planHost) return;
    let cancelled = false;
    let created: Editor | null = null;
    Editor.create(sceneHost, planHost).then(
      (instance) => {
        if (cancelled) instance.dispose();
        else {
          created = instance;
          setEditor(instance);
          exposeTestHook(instance);
        }
      },
      (error: unknown) => {
        console.error(error);
        if (cancelled) return;
        if (error instanceof ProjectStartError) {
          const telemetry = appTelemetry();
          setProjectFailure({
            report: telemetry.report(error.cause, "start") ?? telemetry.crashes().at(-1) ?? null,
          });
        } else setFailure(error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      cancelled = true;
      created?.dispose();
    };
  }, []);

  // Telemetry (ADR 0014): the editor's usage events, its context for crash reports, crashes and a lost GPU
  // told in a notice; and the Start dialog on a browser's first visit.
  useEffect(() => {
    if (!editor) return;
    const telemetry = appTelemetry();
    setCrashContext(() => editor.crashContext());
    const stops = [
      editor.onUsage((event) => telemetry.track(event)),
      editor.viewport.onDeviceLost((message) => {
        telemetry.report(new Error(message), "gpu");
        editor.showNotice("The graphics stopped working. Reload to carry on: your work is saved.", "error", {
          action: { label: "Reload", run: () => location.reload() },
          duration: 3_600_000,
        });
      }),
      lastCrash.subscribe(() => {
        if (!lastCrash.get()) return;
        editor.showNotice("Something went wrong. Your work is saved.", "error", {
          action: { label: "Details", run: () => editor.openHelp("privacy") },
          duration: 10_000,
        });
      }),
    ];
    if (telemetry.sharing)
      telemetry.track(
        sessionStart({ renderer: editor.backend, units: editor.units, view: editor.state.get().viewMode }),
      );
    if (!loadWelcomed() && editor.elements().length === 0) editor.openHelp("start");
    return () => {
      for (const stop of stops) stop();
      setCrashContext(null);
    };
  }, [editor]);

  const viewport = (
    <div className="viewport" data-testid="viewport" data-ready={editor ? "true" : "false"} data-view={mode}>
      <div className={`viewport__panes viewport__panes--${mode}`}>
        <div className="viewport__pane viewport__pane--3d" data-testid="scene-view">
          <div ref={sceneRef} className="viewport__host" />
          {editor && mode !== "plan" ? <ViewOverlays view={editor.sceneView} /> : null}
        </div>
        <div className="viewport__pane viewport__pane--plan" data-testid="plan-view">
          <div ref={planRef} className="viewport__host viewport__host--plan">
            {editor ? <PlanCanvas /> : null}
          </div>
          {editor && mode !== "3d" ? <ViewOverlays view={editor.planView} /> : null}
        </div>
      </div>
      {editor ? (
        <ViewportOverlays />
      ) : (
        <div className="viewport__loading" role={failure ? "alert" : "status"}>
          {failure ? (
            <div className="viewport__failure">
              <strong>3D rendering couldn&apos;t start in this browser.</strong>
              <span>
                Try a recent version of Chrome, Edge, Firefox or Safari with hardware acceleration on.
              </span>
              <code>{failure}</code>
            </div>
          ) : (
            "Starting 3D engine…"
          )}
        </div>
      )}
    </div>
  );

  if (projectFailure) return <CrashScreen problem="project" report={projectFailure.report} />;

  return (
    <EditorContext.Provider value={editor}>
      <AppShell
        top={editor ? <TopBar /> : <Brand />}
        tools={editor ? <ToolRail /> : null}
        main={viewport}
        side={editor ? <Inspector /> : null}
        status={editor ? <StatusLine /> : null}
      />
      {editor ? <PagePicker /> : null}
      {editor ? <ExportDialog /> : null}
      {editor ? <HelpDialog /> : null}
    </EditorContext.Provider>
  );
}

/**
 * A read-only hook for end-to-end tests: where a model point (mm, Z-up) appears on screen in the
 * 3D view (`toScreen`) or the plan (`toPlan`), so a test can point at a known spot on a wall, and
 * the ids of the materials the selected objects’ 3D meshes show (`selectedMeshMaterials`), and how the
 * 3D view is lit (`lighting`: sun or studio, exposure, the sun's strength and position in degrees, and how
 * many lamps shine, and the HDRI sky if there is one), and copies of the walls, openings, underlays, imported
 * models and furniture, and of Find walls' review. It exposes no way to change the document.
 */
function exposeTestHook(editor: Editor) {
  (window as unknown as { houseStudioTest?: unknown }).houseStudioTest = {
    toScreen: (x: number, y: number, z: number) => editor.viewport.projectToScreen([x, y, z]),
    toPlan: (x: number, y: number) => editor.planView.toScreen([x, y, 0]),
    selectedMeshMaterials: () => [
      ...new Set(editor.state.get().selection.flatMap((id) => editor.meshMaterials(id))),
    ],
    lighting: () => {
      const sun = editor.sunState();
      const degrees = (radians: number) => Math.round((radians * 1800) / Math.PI) / 10;
      let lamps = 0;
      editor.viewport.modelRoot.traverseVisible((node) => {
        const lamp = node as typeof node & { isLight?: boolean; intensity?: number };
        if (lamp.isLight && typeof node.userData.candela === "number" && (lamp.intensity ?? 0) > 0) lamps++;
      });
      return {
        sunlit: editor.viewport.sunlit,
        exposure: editor.viewport.exposure,
        sunIntensity: editor.viewport.sunLight.intensity,
        altitude: degrees(sun.altitude),
        azimuth: degrees(sun.azimuth),
        lamps,
        sky: (() => {
          const shown = editor.shownSky();
          if (!shown) return null;
          const background = editor.viewport.scene.background as { isTexture?: boolean } | null;
          return {
            name: shown.picture.name,
            turn: degrees(shown.picture.turn),
            status: shown.status,
            sun: !!shown.sky?.light.sun,
            shown: !!background?.isTexture,
          };
        })(),
      };
    },
    models: () =>
      editor.models().map((m) => ({
        id: m.id,
        name: m.name,
        format: m.format,
        unit: m.unit,
        up: m.up,
        use: m.use,
        bounds: { min: [...m.bounds.min], max: [...m.bounds.max] },
        materials: [...m.materials],
        triangles: m.triangles,
        loaded: editor.modelLibrary.status(m.asset),
      })),
    furniture: () =>
      editor.furniture().map(({ name, item, level, position, elevation, rotation, size, finishes }) => ({
        name,
        item,
        level,
        position: [...position],
        elevation,
        rotation,
        size: [...size],
        finishes: { ...(finishes ?? {}) },
      })),
    walls: () =>
      editor.walls().map((w) => ({
        id: w.id,
        start: w.start,
        end: w.end,
        thickness: w.thickness,
        level: w.level,
        flipped: w.flipped,
      })),
    /**
     * Find walls' review, if one is open: its status, the walls and room names found and what's left out, and
     * how many dimensions the scale was read from (ADR 0015, 0016).
     */
    review: () => {
      const review = editor.review.get();
      return review
        ? {
            status: review.status,
            turn: review.turn,
            walls: review.walls.map((w) => ({ ...w, openings: w.openings.map((o) => ({ ...o })) })),
            droppedWalls: [...review.droppedWalls],
            droppedOpenings: [...review.droppedOpenings],
            rooms: review.rooms.map((r) => ({ name: r.name, at: r.at, confidence: r.confidence })),
            droppedRooms: [...review.droppedRooms],
            scaleFrom: review.scaleFrom,
          }
        : null;
    },
    underlays: () =>
      editor.store
        .all()
        .filter(isUnderlay)
        .map(({ name, level, position, scale, rotation, opacity, pixels, paper, drawing }) => ({
          name,
          level,
          position,
          scale,
          rotation,
          opacity,
          pixels,
          paper: paper ?? null,
          drawing: drawing
            ? { origin: drawing.origin, hidden: [...drawing.hidden], roles: { ...drawing.roles } }
            : null,
        })),
    openings: () =>
      editor.openings().map(({ host, typeId, offset, width, hinge, side }) => ({
        host,
        typeId,
        offset,
        width,
        hinge,
        side,
      })),
  };
}
