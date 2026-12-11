/** The app's version and the commit it was built from, e.g. "0.3.0+616608b" (set in vite.config.ts). */
declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  /** Where crash reports and usage events go when a person shares them; unset, nothing is sent (ADR 0014). */
  readonly VITE_TELEMETRY_URL?: string;
}
