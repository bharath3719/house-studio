import type { ReactNode } from "react";

export interface AppShellProps {
  top: ReactNode;
  tools: ReactNode;
  main: ReactNode;
  side: ReactNode;
  status: ReactNode;
}

/** Editor layout: top bar, tool rail, main canvas, side panel, status bar. */
export function AppShell({ top, tools, main, side, status }: AppShellProps) {
  return (
    <div className="ui-shell">
      <header className="ui-shell__top">{top}</header>
      <nav className="ui-shell__tools" aria-label="Tools">
        {tools}
      </nav>
      <main className="ui-shell__main">{main}</main>
      <aside className="ui-shell__side">{side}</aside>
      <footer className="ui-shell__status">{status}</footer>
    </div>
  );
}

export interface PanelProps {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}

export function Panel({ title, actions, children }: PanelProps) {
  return (
    <section className="ui-panel" aria-label={title}>
      <header className="ui-panel__header">
        <h2 className="ui-panel__title">{title}</h2>
        {actions ? <div className="ui-panel__actions">{actions}</div> : null}
      </header>
      <div className="ui-panel__body">{children}</div>
    </section>
  );
}

export function StatusBar({ children }: { children: ReactNode }) {
  return (
    <div className="ui-status" role="status" aria-live="polite">
      {children}
    </div>
  );
}

export interface StatusItemProps {
  children: ReactNode;
  label?: string;
  tone?: "default" | "muted" | "success" | "warning" | "danger";
  grow?: boolean;
  testId?: string;
}

export function StatusItem({ children, label, tone = "default", grow, testId }: StatusItemProps) {
  return (
    <span
      className={`ui-status__item ui-tone-${tone}${grow ? " ui-status__item--grow" : ""}`}
      data-testid={testId}
    >
      {label ? <span className="ui-status__label">{label}</span> : null}
      {children}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="ui-kbd">{children}</kbd>;
}
