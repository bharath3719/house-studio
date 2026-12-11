import type { CrashReport } from "@keystone/telemetry";
import { Button } from "@keystone/ui";
import { Component, useState, type ReactNode } from "react";
import { downloadKeptProject, downloadReport, setProjectAside } from "../project/rescue";
import { appTelemetry } from "../telemetry";

/** Catches render errors anywhere in the app and shows the recovery screen instead (ADR 0014). */
export class CrashBoundary extends Component<
  { children: ReactNode },
  { failed: boolean; report: CrashReport | null }
> {
  override state = { failed: false, report: null as CrashReport | null };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    const telemetry = appTelemetry();
    this.setState({ report: telemetry.report(error, "render") ?? telemetry.crashes().at(-1) ?? null });
  }

  override render(): ReactNode {
    return this.state.failed ? (
      <CrashScreen problem="render" report={this.state.report} />
    ) : (
      this.props.children
    );
  }
}

/**
 * What's left when the editor can't carry on: after a render crash (reload), or when the project saved in the
 * browser can't be opened (set it aside and start empty). Either way the project can be downloaded first,
 * straight from browser storage, and the report too.
 */
export function CrashScreen({
  problem,
  report,
}: {
  problem: "render" | "project";
  report: CrashReport | null;
}) {
  const [busy, setBusy] = useState(false);
  const sharing = appTelemetry().sharing;
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      console.error(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="crash-screen" role="alert" data-testid="crash-screen">
      <div className="crash-screen__box">
        <h1 className="crash-screen__title">
          {problem === "project" ? "Your project couldn't be opened" : "House Studio stopped working"}
        </h1>
        <p className="crash-screen__lead">
          {problem === "project"
            ? "Something in it tripped up the editor. It's still saved in this browser: download it to keep a copy, then start with an empty project. It will be set aside, not deleted."
            : "Your work is saved in this browser up to your last change. Reload to carry on."}
        </p>
        <div className="crash-screen__actions">
          {problem === "render" ? (
            <Button variant="primary" icon="rotate" onClick={() => location.reload()}>
              Reload
            </Button>
          ) : null}
          <Button icon="save" disabled={busy} onClick={() => void run(() => downloadKeptProject())}>
            Download the project
          </Button>
          {problem === "project" ? (
            <Button
              variant="primary"
              disabled={busy}
              data-testid="crash-start-empty"
              onClick={() =>
                void run(async () => {
                  await setProjectAside();
                  location.reload();
                })
              }
            >
              Start with an empty project
            </Button>
          ) : null}
          {report ? (
            <Button icon="export" disabled={busy} onClick={() => void run(() => downloadReport(report))}>
              Download the report
            </Button>
          ) : null}
        </div>
        {report ? (
          <details className="crash-screen__details">
            <summary>What went wrong</summary>
            <pre>{[report.message, ...report.stack].join("\n")}</pre>
          </details>
        ) : null}
        <p className="crash-screen__note">
          The report has no names, files or plans in it.{" "}
          {sharing
            ? "It's being sent, as you chose to share crash reports."
            : "It stays in this browser unless you send it to us."}
        </p>
      </div>
    </div>
  );
}
