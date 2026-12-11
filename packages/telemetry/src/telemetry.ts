import { browserFamily, osFamily, reduceStack, scrubMessage } from "./scrub";

/** A value an event or a report's context may carry: never free text a person typed (ADR 0014). */
export type PropValue = string | number | boolean;

/** A usage event from a product's fixed vocabulary: a name and a few plain values. */
export interface UsageEvent {
  readonly name: string;
  readonly [prop: string]: PropValue;
}

/** An event as queued and sent: with `t`, the seconds into the session it happened. */
export type LoggedEvent = UsageEvent & { readonly t: number };

/** Synchronous key-value storage for consent and kept reports, such as `localStorage`. */
export interface PrefStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/** Sends a batch's JSON to the endpoint; `final` when the page is going away. Resolves whether it went. */
export type Sender = (url: string, body: string, final: boolean) => Promise<boolean> | boolean;

/** One crash, scrubbed: what a person can read, download and choose to share. */
export interface CrashReport {
  readonly id: string;
  /** What caught it: "error", "rejection", "render", "gpu", "start" or a product's own. */
  readonly kind: string;
  readonly message: string;
  /** The app's own frames as `function path:line:column`; `external` for anything else. */
  readonly stack: readonly string[];
  /** When, as an ISO time. */
  readonly at: string;
  readonly version: string;
  readonly browser: string;
  readonly os: string;
  /** The product's context: renderer, view, tool, how many of each kind of element… */
  readonly context: Readonly<Record<string, PropValue>>;
  /** The last usage events before it. */
  readonly breadcrumbs: readonly LoggedEvent[];
}

/** What goes to the endpoint, version 1. */
export interface Envelope {
  readonly v: 1;
  readonly app: string;
  readonly version: string;
  readonly install: string;
  readonly session: string;
  readonly sent: string;
  readonly events: readonly LoggedEvent[];
  readonly crashes: readonly CrashReport[];
}

/** A batch handed to the sender this session, as it was sent. */
export interface SentBatch {
  readonly at: string;
  readonly body: string;
  readonly ok: boolean;
}

export interface TelemetryOptions {
  /** The product, e.g. "house-studio". */
  readonly app: string;
  /** The build, e.g. "0.3.0+616608b". */
  readonly version: string;
  /** Where batches go. Without one nothing is ever sent. */
  readonly endpoint?: string | null;
  readonly storage: PrefStore;
  /** Storage key prefix, e.g. "house-studio:telemetry:". */
  readonly prefix: string;
  /** The app's origin: stack frames outside it are `external`. */
  readonly origin?: string;
  readonly userAgent?: string;
  readonly send?: Sender;
  readonly now?: () => number;
  readonly randomId?: () => string;
  /** The product's context for a crash report, read when it's made. */
  readonly context?: () => Record<string, PropValue>;
  /** Events that make a batch go at once. */
  readonly batchSize?: number;
  /** Most events kept waiting; the oldest go first. */
  readonly maxQueue?: number;
}

/** Usage events a crash report keeps from before it. */
export const BREADCRUMBS = 10;
/** Crash reports kept on the device. */
export const KEPT_REPORTS = 10;
/** Crash reports made in one session at most, so a loop can't fill the log. */
const SESSION_REPORTS = 20;

const randomUuid = () =>
  globalThis.crypto?.randomUUID?.() ??
  "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 3) | 8).toString(16);
  });

/** The message of anything thrown: `TypeError: …` for errors, the text of a string, else its description. */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message ? `${error.name}: ${error.message}` : error.name;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error);
}

/**
 * Crash reports and usage events for one page load (ADR 0014). Off until `setSharing(true)`: before that,
 * events are only kept in memory as breadcrumbs for crash reports, and crash reports only on the device.
 * Sharing on, events and reports wait in a queue and go to the endpoint in batches, if there is one.
 */
export class Telemetry<E extends UsageEvent = UsageEvent> {
  readonly app: string;
  readonly version: string;
  readonly endpoint: string | null;
  /** A random id for this page load, kept in memory only. */
  readonly session: string;
  private readonly storage: PrefStore;
  private readonly prefix: string;
  private readonly origin: string;
  private readonly userAgent: string;
  private readonly sender: Sender | null;
  private readonly now: () => number;
  private readonly randomId: () => string;
  private readonly context: () => Record<string, PropValue>;
  private readonly batchSize: number;
  private readonly maxQueue: number;
  private readonly started: number;
  private queue: LoggedEvent[] = [];
  private waitingCrashes: CrashReport[] = [];
  private breadcrumbs: LoggedEvent[] = [];
  private sent: SentBatch[] = [];
  private readonly seen = new Set<string>();
  private reported = 0;
  private sending: Promise<boolean> | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(options: TelemetryOptions) {
    this.app = options.app;
    this.version = options.version;
    this.endpoint = options.endpoint || null;
    this.storage = options.storage;
    this.prefix = options.prefix;
    this.origin = options.origin ?? "";
    this.userAgent = options.userAgent ?? "";
    this.sender = options.send ?? null;
    this.now = options.now ?? Date.now;
    this.randomId = options.randomId ?? randomUuid;
    this.context = options.context ?? (() => ({}));
    this.batchSize = options.batchSize ?? 20;
    this.maxQueue = options.maxQueue ?? 100;
    this.started = this.now();
    this.session = this.randomId();
  }

  /** Whether this browser shares anonymous usage and crash reports. */
  get sharing(): boolean {
    return this.read("sharing") === "on";
  }

  /** The random install id, which exists only while sharing is on. */
  get install(): string | null {
    return this.sharing ? this.read("install") : null;
  }

  /** Turns sharing on (making an install id) or off (deleting it and anything waiting to be sent). */
  setSharing(on: boolean): void {
    if (on === this.sharing) return;
    if (on) {
      this.write("sharing", "on");
      if (!this.read("install")) this.write("install", this.randomId());
    } else {
      this.remove("sharing");
      this.remove("install");
      this.queue = [];
      this.waitingCrashes = [];
    }
    this.changed();
  }

  /** Records a usage event: a breadcrumb always, queued to send only while sharing. */
  track(event: E): void {
    const logged: LoggedEvent = { ...event, t: Math.round((this.now() - this.started) / 1000) };
    this.breadcrumbs = [...this.breadcrumbs, logged].slice(-BREADCRUMBS);
    if (!this.sharing) return;
    this.queue = [...this.queue, logged].slice(-this.maxQueue);
    this.changed();
    if (this.queue.length >= this.batchSize) void this.flush();
  }

  /**
   * Makes a crash report from anything thrown, keeps it on the device and, while sharing, sends it soon.
   * Null for one already reported this session (same kind, message and top frame), or past 20 in a session.
   */
  report(error: unknown, kind: string): CrashReport | null {
    if (this.reported >= SESSION_REPORTS) return null;
    const message = scrubMessage(messageOf(error));
    const stack = reduceStack(error instanceof Error ? error.stack : undefined, this.origin);
    const fingerprint = `${kind}|${message}|${stack[0] ?? ""}`;
    if (this.seen.has(fingerprint)) return null;
    this.seen.add(fingerprint);
    this.reported++;
    let context: Record<string, PropValue> = {};
    try {
      context = this.context();
    } catch {
      // A context that throws mustn't lose the report.
    }
    const report: CrashReport = {
      id: this.randomId(),
      kind,
      message,
      stack,
      at: new Date(this.now()).toISOString(),
      version: this.version,
      browser: browserFamily(this.userAgent),
      os: osFamily(this.userAgent),
      context,
      breadcrumbs: this.breadcrumbs,
    };
    this.write("crashes", JSON.stringify([...this.crashes(), report].slice(-KEPT_REPORTS)));
    if (this.sharing) {
      this.waitingCrashes = [...this.waitingCrashes, report];
      void this.flush();
    }
    this.changed();
    return report;
  }

  /** Crash reports kept on the device, oldest first. */
  crashes(): CrashReport[] {
    try {
      const kept: unknown = JSON.parse(this.read("crashes") ?? "[]");
      return Array.isArray(kept) ? (kept as CrashReport[]) : [];
    } catch {
      return [];
    }
  }

  clearCrashes(): void {
    this.remove("crashes");
    this.changed();
  }

  /** What would go in the next batch, or null when nothing waits (or sharing is off). */
  pending(): Omit<Envelope, "sent"> | null {
    const install = this.install;
    if (!install || (!this.queue.length && !this.waitingCrashes.length)) return null;
    return {
      v: 1,
      app: this.app,
      version: this.version,
      install,
      session: this.session,
      events: this.queue,
      crashes: this.waitingCrashes,
    };
  }

  /** The batches handed to the sender this session, newest last. */
  batches(): readonly SentBatch[] {
    return this.sent;
  }

  /**
   * Sends what waits, if sharing is on and there's an endpoint and a sender. A batch that fails is dropped,
   * not retried. `final` when the page is going away (the sender uses a beacon). Resolves whether it went.
   */
  async flush(final = false): Promise<boolean> {
    if (this.sending && !final) return this.sending;
    const pending = this.pending();
    if (!pending || !this.endpoint || !this.sender) return false;
    const at = new Date(this.now()).toISOString();
    const body = JSON.stringify({ ...pending, sent: at } satisfies Envelope);
    this.queue = [];
    this.waitingCrashes = [];
    const endpoint = this.endpoint;
    const sender = this.sender;
    const sending = (async () => {
      let ok: boolean;
      try {
        ok = await sender(endpoint, body, final);
      } catch {
        ok = false;
      }
      this.sent = [...this.sent, { at, body, ok }].slice(-20);
      this.changed();
      return ok;
    })();
    this.sending = sending;
    try {
      return await sending;
    } finally {
      if (this.sending === sending) this.sending = null;
    }
  }

  /** Calls `listener` whenever sharing, the queue, the batches sent or the reports kept change. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  private read(key: string): string | null {
    try {
      return this.storage.get(this.prefix + key);
    } catch {
      return null;
    }
  }

  private write(key: string, value: string): void {
    try {
      this.storage.set(this.prefix + key, value);
    } catch {
      // Storage full or blocked: a preference or a kept report, fine to lose.
    }
  }

  private remove(key: string): void {
    try {
      this.storage.remove(this.prefix + key);
    } catch {
      // As above.
    }
  }
}
