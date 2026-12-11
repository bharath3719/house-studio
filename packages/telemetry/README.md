# @keystone/telemetry

Opt-in crash reports and usage analytics for every product, anonymous by construction ([ADR 0014](../../docs/decisions/0014-onboarding-samples-and-telemetry.md)). No dependencies and no framework; storage, the clock, the sender and the random source are passed in, so it's tested without a browser.

```ts
import { Telemetry, browserPrefs, browserSender, installTelemetry } from "@keystone/telemetry";

type Event = { name: "tool.use"; tool: string } | { name: "export"; format: string; ok: boolean };

const telemetry = new Telemetry<Event>({
  app: "house-studio",
  version: "0.3.0+616608b",
  endpoint: import.meta.env.VITE_TELEMETRY_URL ?? null, // none: nothing is ever sent
  storage: browserPrefs(),
  prefix: "house-studio:telemetry:",
  origin: location.origin,
  userAgent: navigator.userAgent,
  send: browserSender,
  context: () => ({ renderer: "WebGPU", walls: 12 }),
});
installTelemetry(telemetry, window, { onCrash: (report) => showNotice(report) });

telemetry.track({ name: "tool.use", tool: "wall" }); // a breadcrumb; queued only while sharing is on
telemetry.setSharing(true); // the person said yes: an install id is made
```

## What's here

| Module      | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `telemetry` | `Telemetry<E>`: consent (`sharing`, `setSharing`; an install id exists only while sharing is on), usage events (`track`: always a breadcrumb, queued only while sharing), crash reports (`report`: scrubbed, deduplicated per session, the newest 10 kept on the device whatever the consent, sent only while sharing), batching (`flush`: 20 events at once, at most 100 waiting, a failed batch dropped), and what a person can inspect (`pending`, `batches`, `crashes`, `subscribe`) |
| `scrub`     | `scrubMessage` (URLs, paths, email addresses, quoted file names and long numbers out; 500 characters at most), `reduceStack` (the app's own frames as `function path:line:column`, others `external`; V8, Firefox and Safari stacks), `browserFamily` and `osFamily` from a user agent                                                                                                                                                                                                   |
| `browser`   | `browserPrefs` (`localStorage`, or memory where it's blocked), `browserSender` (plain-text POST, a beacon when the page goes away, no cookies), `declinesTracking` (Global Privacy Control, Do Not Track), `installTelemetry` (uncaught errors and rejections become reports; batches go every minute and when the page is hidden)                                                                                                                                                       |

## Rules

- **Off by default.** Nothing is queued, stored or sent about usage until a person turns sharing on; crash reports are only kept on their device.
- **No free text.** A product's events are a fixed vocabulary of names and plain values: never names, file names, paths or document content.
- **No endpoint, no network.** Without an endpoint nothing is ever sent.
