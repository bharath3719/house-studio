import "@keystone/ui/styles.css";
import "./app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { CrashBoundary } from "./components/CrashScreen";
import { loadWelcomed } from "./onboarding/prefs";
import { appTelemetry, noteVisit } from "./telemetry";

// Before anything else: crashes from here on are caught (ADR 0014).
noteVisit(loadWelcomed());
appTelemetry();

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <StrictMode>
    <CrashBoundary>
      <App />
    </CrashBoundary>
  </StrictMode>,
);
