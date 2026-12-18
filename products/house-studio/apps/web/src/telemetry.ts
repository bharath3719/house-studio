import {
  Telemetry,
  browserPrefs,
  browserSender,
  declinesTracking,
  installTelemetry,
  type CrashReport,
  type PropValue,
} from "@keystone/telemetry";
import { Signal } from "./lib/signal";

/**
 * house-studio's usage events (ADR 0014): a fixed vocabulary of names and plain values, never free text. A new
 * event needs a mention in the Privacy tab's note (`components/HelpDialog.tsx`) and in ADR 0014's list too.
 */
export type UsageEvent =
  | {
      name: "session.start";
      renderer: string;
      units: string;
      view: string;
      /** The browser's language, two letters. */
      language: string;
      screen: "small" | "medium" | "large";
      /** Whether this browser has opened the editor before. */
      returning: boolean;
    }
  | { name: "project.new" }
  | { name: "project.open"; from: "file" | "import" }
  | { name: "sample.open"; sample: string }
  | { name: "tool.use"; tool: string }
  | { name: "import"; kind: string; ok: boolean }
  | { name: "export"; format: string; ok: boolean }
  | {
      /**
       * Find walls' review ended (ADR 0015, 0016): what was found, how much was left out, whether the scale was
       * read from the dimensions, and whether walls were made.
       */
      name: "recognize";
      walls: number;
      openings: number;
      rooms: number;
      leftOut: number;
      scaleRead: boolean;
      made: boolean;
      seconds: number;
    }
  | { name: "step"; step: string; minutes: number };

/** The app's version and build, e.g. "0.3.0+616608b". */
export const APP_VERSION = __APP_VERSION__;

/** Where shared reports and events go; none in builds without `VITE_TELEMETRY_URL`, which then send nothing. */
export const TELEMETRY_ENDPOINT = import.meta.env.VITE_TELEMETRY_URL || null;

/** The newest crash report made this session, for the editor to tell the person about. */
export const lastCrash = new Signal<CrashReport | null>(null);

let context: (() => Record<string, PropValue>) | null = null;
let instance: Telemetry<UsageEvent> | null = null;

/** The app's telemetry, made and wired to the window the first time it's asked for. */
export function appTelemetry(): Telemetry<UsageEvent> {
  if (instance) return instance;
  instance = new Telemetry<UsageEvent>({
    app: "house-studio",
    version: APP_VERSION,
    endpoint: TELEMETRY_ENDPOINT,
    storage: browserPrefs(),
    prefix: "house-studio:telemetry:",
    origin: location.origin,
    userAgent: navigator.userAgent,
    send: browserSender,
    context: () => context?.() ?? {},
  });
  installTelemetry(instance, window, { onCrash: (report) => lastCrash.set(report) });
  return instance;
}

/** Sets what a crash report says about the editor: renderer, view, tool and how many of each thing. */
export function setCrashContext(source: (() => Record<string, PropValue>) | null): void {
  context = source;
}

/** Whether the Start dialog should offer sharing: not when the browser asks sites not to track. */
export function offerSharing(): boolean {
  try {
    return !declinesTracking();
  } catch {
    return true;
  }
}

/** The screen's size class, for `session.start`. */
export function screenClass(): "small" | "medium" | "large" {
  const width = window.screen?.width ?? window.innerWidth;
  return width < 1024 ? "small" : width < 1920 ? "medium" : "large";
}

/** What `session.start` says about the editor. */
export interface SessionInfo {
  readonly renderer: string;
  readonly units: string;
  readonly view: string;
}

let returningVisit = false;

/** Notes, once at start, whether this browser has opened the editor before. */
export function noteVisit(returning: boolean): void {
  returningVisit = returning;
}

export function sessionStart(info: SessionInfo): UsageEvent {
  return {
    name: "session.start",
    renderer: info.renderer,
    units: info.units,
    view: info.view,
    language: (navigator.language || "und").slice(0, 2).toLowerCase(),
    screen: screenClass(),
    returning: returningVisit,
  };
}

/** Turns sharing on or off; turned on, the session so far starts with its `session.start`. */
export function setSharing(on: boolean, info: SessionInfo): void {
  const telemetry = appTelemetry();
  const was = telemetry.sharing;
  telemetry.setSharing(on);
  if (on && !was) telemetry.track(sessionStart(info));
}
