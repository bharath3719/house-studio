import type { CrashReport, PrefStore, Sender, Telemetry, UsageEvent } from "./telemetry";

/** `localStorage`, or memory where the browser blocks it (private modes, sandboxed frames). */
export function browserPrefs(): PrefStore {
  try {
    const probe = "__keystone_probe__";
    localStorage.setItem(probe, "1");
    localStorage.removeItem(probe);
    return {
      get: (key) => localStorage.getItem(key),
      set: (key, value) => localStorage.setItem(key, value),
      remove: (key) => localStorage.removeItem(key),
    };
  } catch {
    const memory = new Map<string, string>();
    return {
      get: (key) => memory.get(key) ?? null,
      set: (key, value) => void memory.set(key, value),
      remove: (key) => void memory.delete(key),
    };
  }
}

/**
 * Posts a batch as plain text (so no CORS preflight and no cookies): with `sendBeacon` when the page is going
 * away, else with `fetch`.
 */
export const browserSender: Sender = (url, body, final) => {
  if (final && typeof navigator.sendBeacon === "function")
    return navigator.sendBeacon(url, new Blob([body], { type: "text/plain;charset=UTF-8" }));
  return fetch(url, {
    method: "POST",
    body,
    headers: { "content-type": "text/plain;charset=UTF-8" },
    credentials: "omit",
    keepalive: true,
  }).then(
    (response) => response.ok,
    () => false,
  );
};

/** Whether the browser asks sites not to track (Global Privacy Control or Do Not Track). */
export function declinesTracking(nav: Navigator = navigator): boolean {
  const gpc = (nav as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl;
  const dnt = nav.doNotTrack ?? (globalThis as { doNotTrack?: string }).doNotTrack;
  return gpc === true || dnt === "1" || dnt === "yes";
}

/** Error events browsers fire that aren't crashes: a resize observer catching up, or a cross-origin script. */
const BENIGN = [/^ResizeObserver loop/, /^Script error\.?$/];

export interface InstallOptions {
  /** How often waiting events go, in ms. */
  readonly interval?: number;
  /** Called with each new crash report (not with duplicates). */
  readonly onCrash?: (report: CrashReport) => void;
}

/**
 * Wires telemetry to a window: uncaught errors and promise rejections become crash reports, and waiting
 * events go every minute and when the page is hidden or closed. Returns a function that unwires it.
 */
export function installTelemetry<E extends UsageEvent>(
  telemetry: Telemetry<E>,
  target: Window = window,
  options: InstallOptions = {},
): () => void {
  const crash = (error: unknown, kind: string) => {
    const report = telemetry.report(error, kind);
    if (report) options.onCrash?.(report);
  };
  const onError = (event: ErrorEvent) => {
    const message = event.error instanceof Error ? event.error.message : event.message;
    if (BENIGN.some((pattern) => pattern.test(message ?? ""))) return;
    crash(event.error ?? event.message, "error");
  };
  const onRejection = (event: PromiseRejectionEvent) => crash(event.reason, "rejection");
  const final = () => void telemetry.flush(true);
  const onVisibility = () => target.document.visibilityState === "hidden" && final();
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);
  target.addEventListener("pagehide", final);
  target.document.addEventListener("visibilitychange", onVisibility);
  const timer = target.setInterval(() => void telemetry.flush(), options.interval ?? 60_000);
  return () => {
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onRejection);
    target.removeEventListener("pagehide", final);
    target.document.removeEventListener("visibilitychange", onVisibility);
    target.clearInterval(timer);
  };
}
