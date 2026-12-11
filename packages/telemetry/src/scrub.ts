/**
 * Takes what could identify a person or their files out of error messages and stacks, and reduces a user
 * agent to a browser and an OS family (ADR 0014).
 */

/** Longest message a report keeps, in characters. */
export const MESSAGE_LIMIT = 500;
/** Most stack frames a report keeps. */
export const STACK_LIMIT = 30;

const RULES: readonly (readonly [RegExp, string])[] = [
  // URLs of any scheme, blob: and data: URIs first: they contain paths and @ signs.
  [/\b(?:blob|data):[^\s'"<>`)\]]+/gi, "<url>"],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"<>`)\]]+/gi, "<url>"],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "<email>"],
  // Windows, UNC and POSIX paths (two segments or more, so "a / b" and "/s" stay). Folder names may have
  // spaces, and so may the last name when it ends in an extension ("house plan.dxf").
  [
    /\b[a-z]:\\(?:[^\\\s'"<>`]+(?: [^\\\s'"<>`]+)*\\)*[^\\\s'"<>`]*(?:(?: [^\\\s'"<>`]+)*\.[a-z0-9]{1,8}\b)?/gi,
    "<path>",
  ],
  [/\\\\[^\s'"<>`]+/g, "<path>"],
  [
    /(^|[\s'"(=`])(?:~|\.{1,2})?(?:\/[^\s/'"<>`]+(?: [^\s/'"<>`]+)*(?=\/))+\/[^\s/'"<>`]*(?:(?: [^\s/'"<>`]+)*\.[a-z0-9]{1,8}\b)?/g,
    "$1<path>",
  ],
  // A quoted name with a file extension: "Plan of our house.pdf".
  [/(["'`])[^"'`\n]{1,200}?\.[a-z0-9]{2,5}\1/gi, "$1<file>$1"],
  [/\b\d{6,}\b/g, "<number>"],
];

/** A message with paths, URLs, email addresses, quoted file names and long numbers taken out, cut short. */
export function scrubMessage(text: string): string {
  let out = text;
  for (const [pattern, replacement] of RULES) out = out.replace(pattern, replacement);
  out = out.replace(/\s+/g, " ").trim();
  return out.length > MESSAGE_LIMIT ? `${out.slice(0, MESSAGE_LIMIT - 1)}…` : out;
}

const FRAME_URL =
  /((?:https?|file|blob):\/\/[^\s()]+?|(?:chrome|moz|safari)-extension:\/\/[^\s()]+?):(\d+):(\d+)/;

/**
 * A stack reduced to the app's own frames, as `function path:line:column` with the path inside `origin` and
 * no query; frames from anywhere else (extensions, other sites, evaluated code) are one `external` per run.
 * Reads V8's `at fn (url:1:2)` and Firefox's and Safari's `fn@url:1:2`.
 */
export function reduceStack(stack: string | undefined, origin: string): string[] {
  if (!stack) return [];
  const frames: string[] = [];
  for (const raw of stack.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const v8 = line.startsWith("at ");
    if (!v8 && !line.includes("@")) continue; // the message line, or something unreadable
    const match = FRAME_URL.exec(line);
    let fn = v8
      ? (/^at (?:async )?([^\s(]+) \(/.exec(line)?.[1] ?? "")
      : line.slice(0, line.indexOf("@")).replace(/^async\*/, "");
    fn = fn.replace(/[^\w$.<>[\]/-]/g, "").slice(0, 80);
    let frame = "external";
    if (match && origin && match[1]!.startsWith(origin)) {
      const path = match[1]!.slice(origin.length).split(/[?#]/)[0]!;
      frame = `${fn ? `${fn} ` : ""}${path || "/"}:${match[2]}:${match[3]}`;
    }
    if (frame === "external" && frames[frames.length - 1] === "external") continue;
    frames.push(frame);
    if (frames.length >= STACK_LIMIT) break;
  }
  return frames;
}

/** The browser's family and major version from a user agent, e.g. "Chrome 140", or "Other". */
export function browserFamily(ua: string): string {
  const version = (pattern: RegExp) => pattern.exec(ua)?.[1];
  const named: readonly (readonly [string, RegExp])[] = [
    ["Edge", /\bEdg(?:e|A|iOS)?\/(\d+)/],
    ["Opera", /\bOPR\/(\d+)/],
    ["Samsung Internet", /\bSamsungBrowser\/(\d+)/],
    ["Firefox", /\b(?:Firefox|FxiOS)\/(\d+)/],
    ["Chrome", /\b(?:Chrome|CriOS)\/(\d+)/],
  ];
  for (const [name, pattern] of named) {
    const v = version(pattern);
    if (v) return `${name} ${v}`;
  }
  const safari = /\bSafari\//.test(ua) ? version(/\bVersion\/(\d+)/) : undefined;
  return safari ? `Safari ${safari}` : "Other";
}

/** The operating system's family from a user agent: Windows, macOS, iOS, Android, ChromeOS, Linux or Other. */
export function osFamily(ua: string): string {
  if (/\b(?:iPhone|iPad|iPod)\b/.test(ua)) return "iOS";
  if (/\bAndroid\b/.test(ua)) return "Android";
  if (/\bCrOS\b/.test(ua)) return "ChromeOS";
  if (/\bWindows\b/.test(ua)) return "Windows";
  if (/\bMac OS X\b|\bMacintosh\b/.test(ua)) return "macOS";
  if (/\bLinux\b/.test(ua)) return "Linux";
  return "Other";
}
