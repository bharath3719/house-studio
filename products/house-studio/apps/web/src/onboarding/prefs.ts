/**
 * Per-browser onboarding state (ADR 0014): whether the Start dialog has been seen, whether the first-steps list
 * is showing, and whether anything has been exported here. Preferences only, kept out of the document.
 */

const WELCOME_KEY = "house-studio:welcome";
const FIRST_STEPS_KEY = "house-studio:first-steps";
const EXPORTED_KEY = "house-studio:exported";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // A preference only: fine to lose.
  }
}

/** Whether this browser has seen (and closed) the Start dialog. */
export const loadWelcomed = (): boolean => read(WELCOME_KEY) === "seen";
export const saveWelcomed = (): void => write(WELCOME_KEY, "seen");

/** Whether the first-steps list shows. */
export const loadFirstSteps = (): boolean => read(FIRST_STEPS_KEY) === "on";
export const saveFirstSteps = (on: boolean): void => write(FIRST_STEPS_KEY, on ? "on" : "off");

/** Whether anything has been exported in this browser (the first-steps list's last step). */
export const loadExported = (): boolean => read(EXPORTED_KEY) === "yes";
export const saveExported = (): void => write(EXPORTED_KEY, "yes");
