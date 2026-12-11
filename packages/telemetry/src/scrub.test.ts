import { describe, expect, it } from "vitest";
import { MESSAGE_LIMIT, browserFamily, osFamily, reduceStack, scrubMessage } from "./scrub";

describe("scrubMessage", () => {
  it("takes out URLs, paths, email addresses, quoted file names and long numbers", () => {
    expect(scrubMessage("Failed to fetch https://example.com/plans/mine.pdf?token=abc")).toBe(
      "Failed to fetch <url>",
    );
    expect(scrubMessage("Couldn't load blob:http://localhost:5173/3b1d-44")).toBe("Couldn't load <url>");
    expect(scrubMessage("No access to C:\\Users\\Ana Lopez\\Desktop\\plan.png")).toBe("No access to <path>");
    expect(scrubMessage("ENOENT /home/ana/house/plan.dxf")).toBe("ENOENT <path>");
    // Spaces in names: the whole path goes, and the words after it stay.
    expect(scrubMessage("Can't read C:\\Users\\Ana Lopez\\Our plans\\house plan.hsproj, try again")).toBe(
      "Can't read <path>, try again",
    );
    expect(scrubMessage("ENOENT /home/ana/My plans/house plan.dxf (gone)")).toBe("ENOENT <path> (gone)");
    expect(scrubMessage("C:\\plans\\v2 was not found")).toBe("<path> was not found");
    expect(scrubMessage("/srv/a and /opt/b differ")).toBe("<path> and <path> differ");
    expect(scrubMessage("Sent by ana.lopez+beta@mail.example.org")).toBe("Sent by <email>");
    expect(scrubMessage('Couldn\'t read "Plan of our house.pdf": damaged')).toBe(
      'Couldn\'t read "<file>": damaged',
    );
    expect(scrubMessage("Order 12345678 failed")).toBe("Order <number> failed");
  });

  it("keeps what a developer needs", () => {
    expect(scrubMessage("TypeError: Cannot read properties of undefined (reading 'start')")).toBe(
      "TypeError: Cannot read properties of undefined (reading 'start')",
    );
    expect(scrubMessage("RangeError: 3 / 4 walls at 2400 mm")).toBe("RangeError: 3 / 4 walls at 2400 mm");
  });

  it("cuts long messages short and collapses white space", () => {
    expect(scrubMessage("a\n\n  b")).toBe("a b");
    const long = scrubMessage("x".repeat(2000));
    expect(long).toHaveLength(MESSAGE_LIMIT);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("reduceStack", () => {
  const origin = "https://app.example";

  it("keeps the app's own frames from V8 stacks, without queries", () => {
    const stack = [
      "TypeError: boom",
      "    at Editor.addWall (https://app.example/assets/index-abc.js?v=2:10:5)",
      "    at async handle (https://app.example/assets/index-abc.js:20:7)",
      "    at https://app.example/src/editor/tools.ts:3:1",
      "    at chrome-extension://abcdef/content.js:1:1",
      "    at eval (eval at run (https://other.example/x.js:1:1), <anonymous>:1:1)",
    ].join("\n");
    expect(reduceStack(stack, origin)).toEqual([
      "Editor.addWall /assets/index-abc.js:10:5",
      "handle /assets/index-abc.js:20:7",
      "/src/editor/tools.ts:3:1",
      "external",
    ]);
  });

  it("reads Firefox and Safari stacks", () => {
    const stack = [
      "addWall@https://app.example/assets/index-abc.js:10:5",
      "async*handle@https://app.example/assets/index-abc.js:20:7",
      "@https://app.example/assets/index-abc.js:30:1",
      "fn@https://elsewhere.example/a.js:1:1",
    ].join("\n");
    expect(reduceStack(stack, origin)).toEqual([
      "addWall /assets/index-abc.js:10:5",
      "handle /assets/index-abc.js:20:7",
      "/assets/index-abc.js:30:1",
      "external",
    ]);
  });

  it("is empty without a stack, and keeps at most 30 frames", () => {
    expect(reduceStack(undefined, origin)).toEqual([]);
    const deep = Array.from({ length: 50 }, (_, i) => `    at f${i} (https://app.example/a.js:${i}:1)`);
    expect(reduceStack(deep.join("\n"), origin)).toHaveLength(30);
  });
});

describe("browser and OS families", () => {
  const ua = {
    chromeWindows:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
    edge: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0",
    firefoxMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:135.0) Gecko/20100101 Firefox/135.0",
    safariIphone:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    chromeAndroid:
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
    chromeOs:
      "Mozilla/5.0 (X11; CrOS x86_64 16000.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  };

  it("names the browser and its major version", () => {
    expect(browserFamily(ua.chromeWindows)).toBe("Chrome 140");
    expect(browserFamily(ua.edge)).toBe("Edge 140");
    expect(browserFamily(ua.firefoxMac)).toBe("Firefox 135");
    expect(browserFamily(ua.safariIphone)).toBe("Safari 18");
    expect(browserFamily("curl/8.0")).toBe("Other");
  });

  it("names the OS family", () => {
    expect(osFamily(ua.chromeWindows)).toBe("Windows");
    expect(osFamily(ua.firefoxMac)).toBe("macOS");
    expect(osFamily(ua.safariIphone)).toBe("iOS");
    expect(osFamily(ua.chromeAndroid)).toBe("Android");
    expect(osFamily(ua.chromeOs)).toBe("ChromeOS");
    expect(osFamily("Mozilla/5.0 (X11; Linux x86_64)")).toBe("Linux");
    expect(osFamily("")).toBe("Other");
  });
});
