import { Button, Icon, Kbd, type IconName } from "@keystone/ui";
import type { Telemetry } from "@keystone/telemetry";
import { Fragment, useEffect, useReducer, useRef, useState } from "react";
import { useEditor } from "../editor/context";
import type { Editor, HelpTab } from "../editor/Editor";
import { useSignal } from "../lib/signal";
import { saveWelcomed } from "../onboarding/prefs";
import { SET_ASIDE_KEY, downloadKeptProject, downloadReport, hasProjectSetAside } from "../project/rescue";
import { SAMPLES } from "../samples";
import {
  APP_VERSION,
  TELEMETRY_ENDPOINT,
  appTelemetry,
  offerSharing,
  setSharing,
  type UsageEvent,
} from "../telemetry";
import { TOOLS } from "./ToolRail";

const TABS: readonly { id: HelpTab; label: string; icon: IconName }[] = [
  { id: "start", label: "Start", icon: "logo" },
  { id: "shortcuts", label: "Shortcuts", icon: "keyboard" },
  { id: "privacy", label: "Privacy", icon: "shield" },
];

/** Help (ADR 0014): ways to begin and the samples, every shortcut, and what's shared. Opens itself once. */
export function HelpDialog() {
  const editor = useEditor();
  const tab = useSignal(editor.help);
  return tab ? <HelpBox tab={tab} /> : null;
}

/** Re-renders whenever the telemetry's sharing, queue, batches or reports change. */
function useTelemetry(): Telemetry<UsageEvent> {
  const telemetry = appTelemetry();
  const [, changed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => telemetry.subscribe(changed), [telemetry]);
  return telemetry;
}

function sessionInfo(editor: Editor) {
  return { renderer: editor.backend, units: editor.units, view: editor.state.get().viewMode };
}

function HelpBox({ tab }: { tab: HelpTab }) {
  const editor = useEditor();
  const tabs = useRef<HTMLDivElement>(null);
  const close = () => {
    saveWelcomed();
    editor.closeHelp();
  };

  useEffect(() => {
    tabs.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      saveWelcomed();
      editor.closeHelp();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editor]);

  return (
    <div className="help-dialog" data-testid="help-dialog" onClick={close}>
      <div
        className="help-dialog__box"
        role="dialog"
        aria-modal="true"
        aria-label="Help"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="help-dialog__head">
          <div className="help-dialog__tabs" role="tablist" aria-label="Help" ref={tabs}>
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`help-tab-${t.id}`}
                aria-selected={t.id === tab}
                aria-controls="help-panel"
                className={`help-dialog__tab${t.id === tab ? " is-active" : ""}`}
                data-testid={`help-tab-${t.id}`}
                onClick={() => editor.openHelp(t.id)}
              >
                <Icon name={t.icon} size={16} />
                {t.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="help-dialog__close"
            aria-label="Close"
            data-testid="help-close"
            onClick={close}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
        <div
          className="help-dialog__body"
          id="help-panel"
          role="tabpanel"
          aria-labelledby={`help-tab-${tab}`}
        >
          {tab === "start" ? (
            <StartTab close={close} />
          ) : tab === "shortcuts" ? (
            <ShortcutsTab />
          ) : (
            <PrivacyTab />
          )}
        </div>
      </div>
    </div>
  );
}

// ── Start ───────────────────────────────────────────────────────

function StartTab({ close }: { close: () => void }) {
  const editor = useEditor();
  const telemetry = useTelemetry();
  const [opening, setOpening] = useState<string | null>(null);
  const ways: readonly { id: string; icon: IconName; title: string; detail: string; run: () => void }[] = [
    {
      id: "draw",
      icon: "wall",
      title: "Draw a house",
      detail: "From scratch, with a checklist of first steps",
      run: () => {
        editor.showFirstSteps(true);
        editor.setTool("wall");
      },
    },
    {
      id: "trace",
      icon: "import",
      title: "Trace a plan",
      detail: "From a photo, scan, PDF or DXF",
      run: () => void editor.importFromFile(),
    },
    {
      id: "open",
      icon: "open",
      title: "Open a project",
      detail: "A .hsproj file",
      run: () => void editor.openFromFile(),
    },
  ];

  const openSample = async (id: string) => {
    setOpening(id);
    if (await editor.openSample(id)) close();
    else setOpening(null);
  };

  return (
    <div className="start">
      <div className="start__intro">
        <h2 className="start__title">New project</h2>
        <p className="start__lead">Projects stay in this browser until you save them to a file.</p>
      </div>
      <div className="start__ways">
        {ways.map((w) => (
          <button
            key={w.id}
            type="button"
            className="start__way"
            data-testid={`start-${w.id}`}
            onClick={() => {
              close();
              w.run();
            }}
          >
            <span className="start__way-icon">
              <Icon name={w.icon} size={20} />
            </span>
            <strong>{w.title}</strong>
            <span>{w.detail}</span>
          </button>
        ))}
      </div>
      <h3 className="start__heading">Samples</h3>
      <div className="start__samples">
        {SAMPLES.map((s) => (
          <button
            key={s.id}
            type="button"
            className="sample-card"
            data-testid={`sample-${s.id}`}
            disabled={opening !== null}
            aria-busy={opening === s.id}
            onClick={() => void openSample(s.id)}
          >
            <img className="sample-card__picture" src={s.thumbnail} alt="" width={640} height={360} />
            <span className="sample-card__text">
              <strong>{s.name}</strong>
              <span className="sample-card__facts">{s.facts}</span>
              <span className="sample-card__description">{s.description}</span>
            </span>
          </button>
        ))}
      </div>
      {offerSharing() || telemetry.sharing ? (
        <label className="start__share">
          <input
            type="checkbox"
            data-testid="start-share"
            checked={telemetry.sharing}
            onChange={(e) => setSharing(e.currentTarget.checked, sessionInfo(editor))}
          />
          <span>
            Share anonymous usage and crash reports. Never your plans, names or files.{" "}
            <button type="button" className="help-dialog__link" onClick={() => editor.openHelp("privacy")}>
              What&apos;s shared
            </button>
          </span>
        </label>
      ) : null}
    </div>
  );
}

// ── Shortcuts ───────────────────────────────────────────────────

const MAC =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD = MAC ? "⌘" : "Ctrl";

type Shortcut = { readonly keys: readonly (readonly string[])[]; readonly label: string };

/** Every shortcut, grouped; key combinations are lists of keys, alternatives are separate lists. */
const SHORTCUTS: readonly { group: string; items: readonly Shortcut[] }[] = [
  {
    group: "Tools",
    items: TOOLS.map((t) => ({ keys: [[t.shortcut]], label: t.label })),
  },
  {
    group: "Moving around",
    items: [
      { keys: [["W"], ["A"], ["S"], ["D"]], label: "Move the view (hold)" },
      { keys: [["Q"], ["E"]], label: "Down and up (in the plan, zoom)" },
      { keys: [["Shift"]], label: "Move faster, with the keys above" },
      { keys: [["F"]], label: "Fit everything in view" },
      { keys: [["P"]], label: "Switch between the plan and 3D" },
      { keys: [["PgUp"], ["PgDn"]], label: "Level up and down" },
      { keys: [["Drag"]], label: "Orbit (in the plan, pan)" },
      { keys: [["Right-drag"]], label: "Pan" },
      { keys: [["Scroll"]], label: "Zoom" },
    ],
  },
  {
    group: "Drawing",
    items: [
      { keys: [["3.6m", "Enter"]], label: "Type a length (12' 6\", 120cm…)" },
      { keys: [["4000<90", "Enter"]], label: "A length at an angle" },
      { keys: [["600", "Enter"]], label: "A door or window this far from the nearer corner" },
      { keys: [["Shift"]], label: "Walls in 15° steps (hold)" },
      { keys: [["Alt"]], label: "Walls at any angle (hold)" },
      { keys: [["Backspace"]], label: "Take back the last corner" },
      { keys: [["Esc"]], label: "Finish, or cancel what's under way" },
      { keys: [["Double-click"]], label: "Finish walls; on a room's name, rename it" },
      { keys: [["Space"]], label: "Turn furniture" },
      { keys: [["click"]], label: "Find walls: leave out or put back" },
      { keys: [["Enter"]], label: "Find walls: make the walls" },
    ],
  },
  {
    group: "Editing",
    items: [
      { keys: [[MOD, "Z"]], label: "Undo" },
      {
        keys: [
          [MOD, "Shift", "Z"],
          [MOD, "Y"],
        ],
        label: "Redo",
      },
      { keys: [["Delete"]], label: "Delete what's selected" },
      { keys: [["←"], ["→"], ["↑"], ["↓"]], label: "Nudge 100 mm (Shift: 10 mm)" },
      { keys: [[MOD, "A"]], label: "Select everything" },
      { keys: [["Shift", "click"]], label: "Add to the selection; with paint, a whole room" },
      { keys: [["Alt", "click"]], label: "Paint: pick up a material" },
    ],
  },
  {
    group: "Files and help",
    items: [
      { keys: [[MOD, "S"]], label: "Save the project to a file" },
      { keys: [[MOD, "Shift", "S"]], label: "Save as a new file" },
      { keys: [[MOD, "O"]], label: "Open a project file" },
      { keys: [[MOD, "E"]], label: "Export a plan, picture or model" },
      { keys: [["?"]], label: "These shortcuts" },
    ],
  },
];

function ShortcutsTab() {
  return (
    <div className="shortcuts" data-testid="shortcuts">
      {SHORTCUTS.map((g) => (
        <section key={g.group} className="shortcuts__group">
          <h3 className="shortcuts__heading">{g.group}</h3>
          <dl className="shortcuts__list">
            {g.items.map((item) => (
              <Fragment key={item.label}>
                <dt>
                  {item.keys.map((combo, i) => (
                    <span key={i} className="shortcuts__combo">
                      {i > 0 ? <span className="shortcuts__or">or</span> : null}
                      {combo.map((key, j) => (
                        <Fragment key={j}>
                          {j > 0 ? <span className="shortcuts__plus">+</span> : null}
                          <Kbd>{key}</Kbd>
                        </Fragment>
                      ))}
                    </span>
                  ))}
                </dt>
                <dd>{item.label}</dd>
              </Fragment>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

// ── Privacy ─────────────────────────────────────────────────────

const pretty = (json: string) => {
  try {
    return JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    return json;
  }
};

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function PrivacyTab() {
  const editor = useEditor();
  const telemetry = useTelemetry();
  const [setAside, setSetAside] = useState(false);
  useEffect(() => {
    let live = true;
    void hasProjectSetAside().then((found) => live && setSetAside(found));
    return () => {
      live = false;
    };
  }, []);
  const pending = telemetry.pending();
  const batches = telemetry.batches();
  const crashes = [...telemetry.crashes()].reverse();

  return (
    <div className="privacy">
      <p className="privacy__lead">
        Your projects stay in this browser unless you save or export them. House Studio never sends your
        plans, names, files or anything you type.
      </p>
      <label className="privacy__switch">
        <input
          type="checkbox"
          data-testid="privacy-share"
          checked={telemetry.sharing}
          onChange={(e) => setSharing(e.currentTarget.checked, sessionInfo(editor))}
        />
        <strong>Share anonymous usage and crash reports</strong>
      </label>
      <p className="privacy__note">
        Off unless you turn it on. With it on, House Studio is told which tools and file formats are used,
        whether imports and exports work, how many walls and room names Find walls finds, how many you leave
        out and whether it read the scale, how many minutes the first steps take, your browser, language,
        screen size and renderer, and crash reports: the error, where in the code it happened, and how many
        walls, rooms and so on the project has. A random id for this browser is made when you turn it on and
        deleted when you turn it off.
      </p>
      <p className="privacy__note" data-testid="privacy-endpoint">
        {TELEMETRY_ENDPOINT
          ? `Shared with ${new URL(TELEMETRY_ENDPOINT).host}, never with anyone else.`
          : "This build sends nothing: it has nowhere to send to yet. What would be sent is shown below."}
      </p>

      {telemetry.sharing ? (
        <section className="privacy__section">
          <h3 className="privacy__heading">Waiting to be sent</h3>
          {pending ? (
            <pre className="privacy__json" data-testid="privacy-pending">
              {JSON.stringify(pending, null, 2)}
            </pre>
          ) : (
            <p className="privacy__note">Nothing.</p>
          )}
        </section>
      ) : null}

      {batches.length ? (
        <section className="privacy__section">
          <h3 className="privacy__heading">Sent this session</h3>
          {batches.map((b, i) => (
            <details key={i} className="privacy__item">
              <summary>
                {time(b.at)} · {b.ok ? "sent" : "couldn't be sent, dropped"}
              </summary>
              <pre className="privacy__json">{pretty(b.body)}</pre>
            </details>
          ))}
        </section>
      ) : null}

      <section className="privacy__section">
        <h3 className="privacy__heading">Crash reports in this browser</h3>
        <p className="privacy__note">
          Kept here whether or not you share, so you can send one to us yourself. They have no names, files or
          plans in them.
        </p>
        {crashes.length ? (
          <>
            <ul className="privacy__reports" data-testid="crash-reports">
              {crashes.map((r) => (
                <li key={r.id} className="privacy__report">
                  <details className="privacy__item">
                    <summary data-testid="crash-report">
                      {time(r.at)} · {r.message}
                    </summary>
                    <pre className="privacy__json">{JSON.stringify(r, null, 2)}</pre>
                  </details>
                  <div className="privacy__actions">
                    <Button icon="save" onClick={() => void downloadReport(r)}>
                      Download
                    </Button>
                    <Button
                      icon="copy"
                      onClick={() => void navigator.clipboard?.writeText(JSON.stringify(r, null, 2))}
                    >
                      Copy
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
            <Button icon="trash" variant="ghost" onClick={() => telemetry.clearCrashes()}>
              Clear the reports
            </Button>
          </>
        ) : (
          <p className="privacy__note">None.</p>
        )}
      </section>

      {setAside ? (
        <section className="privacy__section">
          <h3 className="privacy__heading">A project set aside after a crash</h3>
          <p className="privacy__note">It couldn&apos;t be opened, so the editor started empty instead.</p>
          <Button icon="save" onClick={() => void downloadKeptProject(SET_ASIDE_KEY)}>
            Download it
          </Button>
        </section>
      ) : null}

      <p className="privacy__version" data-testid="app-version">
        House Studio {APP_VERSION}
      </p>
    </div>
  );
}
