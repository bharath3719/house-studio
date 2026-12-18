# 0014: Onboarding teaches by doing, samples are saved documents, and crash reports and usage analytics are opt-in, anonymous and visible

- **Status:** Proposed
- **Date:** 2026-12-11 (events amended 2026-12-12 by ADR 0015)

## Context

house-studio M3 slice 5 adds onboarding, sample projects, crash reporting and analytics, "privacy-respecting" (MILESTONES M3). The private beta starts at the end of M3. Its people arrive with no one beside them to show the tools, and the PRD measures the beta by time to a first 3D house (under 10 minutes for a new user), week-4 retention of activated users and the share and export rate. The PRD's quality bar also promises no data loss on a crash, private projects by default, and nothing used for training without explicit opt-in.

There's no server yet: accounts, cloud projects and the API come in M6 (`services/api` is a placeholder). Everything the editor does today happens in the browser, and a project never leaves it unless its owner saves or exports a file.

What's expensive to change:

- **The consent model.** Whatever beta users are told about data on day one is a promise kept for good. Moving from opt-out to opt-in later loses the data history; moving the other way breaks trust.
- **The wire format** of reports and events, once a server stores them and dashboards read them.
- **What a sample is,** since samples are made by hand and pile up over time.
- **Where telemetry code lives,** since every product in the portfolio will need the same thing.

## Decision

### Onboarding

- **A Start dialog** opens by itself on a browser's first visit, when the project restored is empty. It offers ways to begin: draw a house (the wall tool, with the first-steps list), trace a plan (the import picker), open a project file, or open a sample. It closes for good once closed; the top bar's Help button and the **?** key open it again.
- **The same dialog has two more tabs:** Shortcuts (every key, grouped) and Privacy (the sharing switch, what's shared, and crash reports).
- **A first-steps list,** not a tour. Six steps to a first house: draw walls, close a room, add a door and a window, put a roof on, furnish a room, export. Each step is ticked when the document has it, so it is derived, never stored, and it can't drift out of step with the project (undo unticks). A step's button starts its tool. It shows when someone picks Draw a house and stays until it's closed (per browser); once all six are done it says the first house is done and points to Help.
- **An empty project shows a quiet hint** in the views (draw walls, drop a plan, open Help), which never takes a click.
- No coach marks or overlays that block the editor: they get skipped, break whenever the interface moves, and stop people doing the thing they are being taught.

### Sample projects

- **A sample is a saved document**: the house-studio JSON document format (the shape of `autosave.json`), plus a small manifest entry with its name, a line of facts, a thumbnail and how to show it (view, sun). A sample made today keeps opening, since documents migrate (`parseDocument`).
- **Samples are built in the real editor**, by scripted runs of it (Playwright, run on demand), so they're drawn with the same tools, snapping and commit hooks as a person's house, and they're rebuilt rather than hand-edited. The Family house is the M2 demo's house.
- **Opening a sample is one undo step,** like New project: everything else in the document is removed and the sample's entities put in one transaction, so undo brings back what was there, and there's no confirm dialog. The file the project was saved to is forgotten.
- **Samples are bundled with the app,** each in its own lazily loaded chunk, with a WebP thumbnail rendered by the app's own PNG export. They need no network once the app is cached. Samples have no assets yet; one that does will list them in its manifest, and its bytes go into the asset store before the commit (ADR 0010).
- **Unit tests open every sample** and check it is whole: it migrates, its rooms already match its walls, every wall's thickness is its type's, every furniture item is in the catalog, every finish's material exists, and it needs no assets.

### Telemetry: the rules

- **Off until someone turns it on.** One switch per browser, "Share anonymous usage and crash reports", unticked. It's offered once, in the Start dialog, and lives in Help → Privacy. With Global Privacy Control or Do Not Track on, the Start dialog doesn't offer it; the Privacy tab still can.
- **Nothing leaves the browser unless the switch is on and the build names an endpoint** (`VITE_TELEMETRY_URL`). Builds without one send nothing at all, and the Privacy tab says so. No third-party scripts, SDKs or cookies.
- **Anonymous by construction.** Events come from a fixed, typed vocabulary with no free text: never a project's or room's name, a file name, a path, document content, a picture or an IP address. A random install id is made when the switch is turned on and deleted, with anything queued, when it's turned off; a session id lives in memory for one page load. No fingerprinting. Whatever server receives them must not keep IP addresses or user agents.
- **Visible.** The Privacy tab lists exactly what has been queued and sent this session, byte for byte, and every crash report kept.

### Crash reports

- **Caught:** uncaught errors and promise rejections, React render errors (an error boundary around the app), the GPU device or WebGL context being lost, and a project that can't be opened at start.
- **A report** has the kind, the message (paths, URLs, email addresses, quoted file names and long numbers removed, cut to 500 characters), the stack reduced to the app's own files with line and column (other frames say `external`), the time, the app's version and build, the browser and OS families with major versions, the renderer (WebGPU or WebGL2), the view mode and tool, the counts of each kind of element, and the last 10 usage events as breadcrumbs. Same message and top frame twice in a session are one report.
- **Kept on the device whether or not sharing is on:** the last 10 reports, in the browser's storage, to copy or download and send by hand. Sent only with sharing on.
- **Recovery:** autosave already keeps every change, so a crash loses nothing that was committed. An error during use shows a notice ("Something went wrong. Your work is saved.") with the report a click away. A render crash or a project that can't open at start shows a recovery screen: Reload, Download the project (a `.hsproj` made from what's saved in the browser, with its assets) and Download the report. When the project itself won't open, Start with an empty project sets it aside (kept in browser storage, never deleted; the Privacy tab offers it for download) rather than deleting it.

### Usage analytics

- **Events:** `session.start` (renderer, units, view, language, screen size class, first visit or returning), `project.new`, `project.open` (from the Open button, or a file dropped or imported), `sample.open` (which), `tool.use` (which tool, first time in a session), `import` (kind and whether it worked), `export` (format and whether it worked), `step` (a first-steps step done, and minutes into the session it happened), and since ADR 0015 `recognize` (when Find walls' review ends: how many walls, openings and, since ADR 0016, room names were found, how many were left out, whether the scale was read from the dimensions, whether walls were made, and the seconds finding took). Crash reports travel beside the events, not as one. These answer the PRD's metrics: time to a first house, retention (install id by week), export rate, and where imports fail.
- **Delivery:** batched, as JSON, to the endpoint: when 20 events wait, every minute, and when the page is hidden (`sendBeacon`). At most 100 wait; a batch that fails is dropped, never retried into a pile. Envelope, version 1: `{ v: 1, app, version, install, session, sent, events: [{ name, at, …props }], crashes: [report] }`.

### Where it lives

- **`@keystone/telemetry`,** a new shared package with no dependencies and no framework: consent, the event queue and its transport, crash capture and report building, scrubbing, and browser and OS families from the user agent. Storage, the clock, the sender and the random source are passed in, so it's unit-tested without a browser. A product brings its own event vocabulary and context.
- **The app's version** is `package.json`'s (0.3.0 for M3) plus the short git commit, built in; reports and events carry it.

## Alternatives considered

- **Opt-out analytics** (on until turned off, as most products do). More data, but the beta's people are trusting us with their homes' plans, ePrivacy rules want consent for an identifier kept on the device, and the retention metric needs one. Opt-in with a plain switch and a visible log keeps the promise simple.
- **A hosted analytics or error service** (Sentry, PostHog, Plausible and the like). Fast to start, but a third-party script in the editor, sends data before consent unless carefully wrapped, and its payloads include URLs, user agents and IPs by default. Our needs are a handful of events and a report shape; a self-hosted endpoint in M6's API can take them, and switching to a service later only means a new sender.
- **Cookie-less analytics with no identifier at all.** No consent needed, but it can't measure retention, which the PRD's beta metric needs.
- **A guided tour with coach marks.** Familiar, but blocking overlays get skipped and break when the interface changes; the first-steps list teaches through the real tools and measures the same journey.
- **Samples as TypeScript builders** (like the furniture catalog), or **as `.hsproj` files.** Builders type-check but don't run the editor's commit hooks (rooms, wall types, materials), so they'd need a second way to make a whole document; `.hsproj` is a zip, not diffable. JSON documents built by the editor are both whole and readable.
- **Opening samples with a confirm dialog,** as opening a file does. New project already set the pattern of an undo step instead, and samples are opened by people trying things.

## Consequences

- People land in a dialog that offers a working house in one click, and those who start blank get a list that ends at an exported house.
- Until the M6 API exists nothing is sent; the beta's data comes from people who opt in once a build names an endpoint. Reports kept on the device can still be sent by hand.
- Every new event needs a type in the vocabulary, a line in the Privacy tab's explanation, and no free text. A new kind of crash needs a scrub test if it can carry user text.
- Samples cost a scripted run to make or change; their tests catch ones that rot. Thumbnails are pictures and must be rebuilt when the look changes a lot.
- Production stacks are minified: reports carry the build so they can be read against that build's source maps, which aren't shipped yet.
