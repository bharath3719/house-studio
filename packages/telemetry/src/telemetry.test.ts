import { describe, expect, it } from "vitest";
import { declinesTracking } from "./browser";
import { KEPT_REPORTS, Telemetry, type Envelope, type PrefStore, type UsageEvent } from "./telemetry";

type Event = { name: "tool.use"; tool: string } | { name: "export"; format: string; ok: boolean };

function memory(): PrefStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: (key) => data.get(key) ?? null,
    set: (key, value) => void data.set(key, value),
    remove: (key) => void data.delete(key),
  };
}

function setup(
  options: { endpoint?: string | null; fail?: boolean; batchSize?: number; maxQueue?: number } = {},
) {
  const storage = memory();
  const sent: { url: string; body: Envelope; final: boolean }[] = [];
  let clock = Date.UTC(2026, 11, 11, 9, 0, 0);
  let ids = 0;
  const telemetry = new Telemetry<Event>({
    app: "house-studio",
    version: "0.3.0+abc1234",
    endpoint: options.endpoint === undefined ? "https://t.example/v1" : options.endpoint,
    storage,
    prefix: "hs:t:",
    origin: "https://app.example",
    userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0.0.0 Safari/537.36",
    send: (url, body, final) => {
      sent.push({ url, body: JSON.parse(body) as Envelope, final });
      return !options.fail;
    },
    now: () => clock,
    randomId: () => `id-${++ids}`,
    context: () => ({ renderer: "WebGPU", walls: 4 }),
    batchSize: options.batchSize,
    maxQueue: options.maxQueue,
  });
  return {
    telemetry,
    storage,
    sent,
    tick: (seconds: number) => {
      clock += seconds * 1000;
    },
  };
}

describe("consent", () => {
  it("is off by default: events stay in memory, nothing waits and nothing is sent", async () => {
    const { telemetry, storage, sent } = setup();
    expect(telemetry.sharing).toBe(false);
    expect(telemetry.install).toBeNull();
    telemetry.track({ name: "tool.use", tool: "wall" });
    expect(telemetry.pending()).toBeNull();
    expect(await telemetry.flush()).toBe(false);
    expect(sent).toHaveLength(0);
    expect([...storage.data.keys()]).toEqual([]);
  });

  it("turned on makes an install id; turned off deletes it and what was waiting", () => {
    const { telemetry, storage } = setup();
    telemetry.setSharing(true);
    expect(telemetry.sharing).toBe(true);
    expect(telemetry.install).toBe("id-2"); // id-1 is the session
    telemetry.track({ name: "tool.use", tool: "wall" });
    expect(telemetry.pending()?.events).toHaveLength(1);
    telemetry.setSharing(false);
    expect(telemetry.install).toBeNull();
    expect(telemetry.pending()).toBeNull();
    expect(storage.data.has("hs:t:install")).toBe(false);
    telemetry.setSharing(true);
    expect(telemetry.install).toBe("id-3"); // a new one: the old can't be linked to it
  });

  it("tells subscribers about changes", () => {
    const { telemetry } = setup();
    let calls = 0;
    const stop = telemetry.subscribe(() => calls++);
    telemetry.setSharing(true);
    telemetry.track({ name: "tool.use", tool: "wall" });
    stop();
    telemetry.track({ name: "tool.use", tool: "door" });
    expect(calls).toBe(2);
  });

  it("reads Global Privacy Control and Do Not Track", () => {
    expect(declinesTracking({ globalPrivacyControl: true } as unknown as Navigator)).toBe(true);
    expect(declinesTracking({ doNotTrack: "1" } as unknown as Navigator)).toBe(true);
    expect(declinesTracking({ doNotTrack: "unspecified" } as unknown as Navigator)).toBe(false);
  });
});

describe("usage events", () => {
  it("go in a batch with the envelope, timed into the session", async () => {
    const { telemetry, sent, tick } = setup();
    telemetry.setSharing(true);
    tick(12);
    telemetry.track({ name: "tool.use", tool: "wall" });
    tick(30);
    telemetry.track({ name: "export", format: "pdf", ok: true });
    expect(await telemetry.flush()).toBe(true);
    expect(sent).toHaveLength(1);
    const { url, body, final } = sent[0]!;
    expect(url).toBe("https://t.example/v1");
    expect(final).toBe(false);
    expect(body).toEqual({
      v: 1,
      app: "house-studio",
      version: "0.3.0+abc1234",
      install: "id-2",
      session: "id-1",
      sent: "2026-12-11T09:00:42.000Z",
      events: [
        { name: "tool.use", tool: "wall", t: 12 },
        { name: "export", format: "pdf", ok: true, t: 42 },
      ],
      crashes: [],
    });
    expect(telemetry.pending()).toBeNull();
    expect(telemetry.batches()).toHaveLength(1);
    expect(JSON.parse(telemetry.batches()[0]!.body)).toEqual(body);
  });

  it("go at once when a batch is full, and keep at most the newest", async () => {
    const { telemetry, sent } = setup({ batchSize: 3, maxQueue: 5, endpoint: null });
    telemetry.setSharing(true);
    for (const tool of ["a", "b", "c", "d", "e", "f", "g"]) telemetry.track({ name: "tool.use", tool });
    // No endpoint: nothing goes, and the queue keeps the newest five.
    expect(sent).toHaveLength(0);
    expect(telemetry.pending()?.events.map((e) => e.tool)).toEqual(["c", "d", "e", "f", "g"]);

    const live = setup({ batchSize: 3 });
    live.telemetry.setSharing(true);
    for (const tool of ["a", "b", "c"]) live.telemetry.track({ name: "tool.use", tool });
    await Promise.resolve();
    expect(live.sent).toHaveLength(1);
    expect(live.sent[0]!.body.events).toHaveLength(3);
  });

  it("are dropped, not retried, when a batch fails", async () => {
    const { telemetry, sent } = setup({ fail: true });
    telemetry.setSharing(true);
    telemetry.track({ name: "tool.use", tool: "wall" });
    expect(await telemetry.flush(true)).toBe(false);
    expect(sent[0]!.final).toBe(true);
    expect(telemetry.pending()).toBeNull();
    expect(telemetry.batches()[0]!.ok).toBe(false);
  });
});

describe("crash reports", () => {
  const error = () => {
    const e = new TypeError("Cannot read 'x' of C:\\Users\\ana\\plan.png");
    e.stack = [
      "TypeError: Cannot read 'x'",
      "    at addWall (https://app.example/assets/index.js:10:5)",
      "    at chrome-extension://x/y.js:1:1",
    ].join("\n");
    return e;
  };

  it("are scrubbed, carry context and breadcrumbs, and are kept on the device without sharing", () => {
    const { telemetry, sent, tick } = setup();
    telemetry.track({ name: "tool.use", tool: "wall" });
    tick(5);
    const report = telemetry.report(error(), "error");
    expect(report).toEqual({
      id: "id-2",
      kind: "error",
      message: "TypeError: Cannot read 'x' of <path>",
      stack: ["addWall /assets/index.js:10:5", "external"],
      at: "2026-12-11T09:00:05.000Z",
      version: "0.3.0+abc1234",
      browser: "Chrome 140",
      os: "Windows",
      context: { renderer: "WebGPU", walls: 4 },
      breadcrumbs: [{ name: "tool.use", tool: "wall", t: 0 }],
    });
    expect(telemetry.crashes()).toEqual([report]);
    expect(telemetry.pending()).toBeNull();
    expect(sent).toHaveLength(0);
  });

  it("are made once per session for the same crash, and the newest ten are kept", () => {
    const { telemetry } = setup();
    expect(telemetry.report(error(), "error")).not.toBeNull();
    expect(telemetry.report(error(), "error")).toBeNull();
    expect(telemetry.report(error(), "render")).not.toBeNull();
    for (let i = 0; i < 12; i++) telemetry.report(new Error(`boom ${i}`), "rejection");
    const kept = telemetry.crashes();
    expect(kept).toHaveLength(KEPT_REPORTS);
    expect(kept.at(-1)!.message).toBe("Error: boom 11");
    telemetry.clearCrashes();
    expect(telemetry.crashes()).toEqual([]);
  });

  it("go straight away while sharing", async () => {
    const { telemetry, sent } = setup();
    telemetry.setSharing(true);
    telemetry.report("Unhandled thing", "rejection");
    await Promise.resolve();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body.crashes.map((c) => c.message)).toEqual(["Unhandled thing"]);
  });

  it("survive a context that throws and odd things thrown", () => {
    const telemetry = new Telemetry<UsageEvent>({
      app: "a",
      version: "1",
      storage: memory(),
      prefix: "",
      context: () => {
        throw new Error("no editor");
      },
    });
    expect(telemetry.report({ message: "object with a message" }, "error")?.message).toBe(
      "object with a message",
    );
    expect(telemetry.report(42, "error")?.context).toEqual({});
  });
});
