import { estimateShallowMemoryUsageOf, heapStats } from "bun:jsc";
import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe } from "harness";
import path from "node:path";
import { extraMemoryOf } from "./extra-memory";
import { parseHeapSnapshot, summarizeByType } from "./heap";

type InspectorSnapshot = Bun.HeapSnapshot & { type: "Inspector" };

describe("Native types report their size correctly", () => {
  it("FormData", () => {
    var formData = new FormData();
    globalThis.formData = formData;
    let original = estimateShallowMemoryUsageOf(formData);
    formData.append("a", Buffer.alloc(1024 * 1024 * 8, "abc").toString());
    const afterBuffer = estimateShallowMemoryUsageOf(formData);
    expect(afterBuffer).toBeGreaterThan(original + 1024 * 1024 * 8);
    formData.append("a", new Blob([Buffer.alloc(1024 * 1024 * 2, "yooa")]));
    const afterBlob = estimateShallowMemoryUsageOf(formData);
    expect(afterBlob).toBeGreaterThan(afterBuffer + 1024 * 1024 * 2);
    formData.append("a", new Blob([Buffer.alloc(1024 * 1024 * 2, "yooa")]));
    const afterBlob2 = estimateShallowMemoryUsageOf(formData);
    expect(afterBlob2).toBeGreaterThan(afterBlob + 1024 * 1024 * 2);

    const snapshot = Bun.generateHeapSnapshot();
    const parsed = parseHeapSnapshot(snapshot as InspectorSnapshot);
    const summariesList = Array.from(summarizeByType(parsed));
    const summariesMap = new Map(summariesList.map(summary => [summary.name, summary]));

    expect(summariesMap.get("FormData")?.size).toBeGreaterThan(
      // Test that FormData includes the size of the strings and the blobs
      1024 * 1024 * 8 + 1024 * 1024 * 2 + 1024 * 1024 * 2,
    );

    delete globalThis.formData;
  });

  it("Request", () => {
    var request = new Request("https://example.com", {
      body: Buffer.alloc(1024 * 1024 * 2, "yoo"),
    });
    globalThis.request = request;

    const snapshot = Bun.generateHeapSnapshot();
    const parsed = parseHeapSnapshot(snapshot as InspectorSnapshot);
    const summariesList = Array.from(summarizeByType(parsed));
    const summariesMap = new Map(summariesList.map(summary => [summary.name, summary]));

    expect(summariesMap.get("Request")?.size).toBeGreaterThan(1024 * 1024 * 2);
    expect(summariesMap.get("Request")?.size).toBeLessThan(1024 * 1024 * 4);

    delete globalThis.request;
  });

  it("Response", () => {
    var response = new Response(Buffer.alloc(1024 * 1024 * 4, "yoo"), {
      headers: {
        "Content-Type": "text/plain",
      },
    });
    globalThis.response = response;

    const snapshot = Bun.generateHeapSnapshot();
    const parsed = parseHeapSnapshot(snapshot as InspectorSnapshot);
    const summariesList = Array.from(summarizeByType(parsed));
    const summariesMap = new Map(summariesList.map(summary => [summary.name, summary]));

    expect(summariesMap.get("Response")?.size).toBeGreaterThan(1024 * 1024 * 4);

    delete globalThis.response;
  });

  it("URL (heap size reporting bug)", () => {
    for (let i = 0; i < 500; i++) {
      // need to use String.repeat(4096) here to ensure lots of tiny strings get allocated and joined.
      // need to assign it to a global to ensure JSC and Bun do not eliminate it.
      globalThis.url = new URL("Hello, 世界! 🌍".repeat(4096), "https://developer.mozilla.org");
    }

    // Expected: < 9007199254740991
    // Received: 18446744073706270000
    expect(heapStats().extraMemorySize).toBeLessThan(Number.MAX_SAFE_INTEGER);

    delete globalThis.url;
  });

  it("URL", () => {
    const searchParams = new URLSearchParams();
    for (let i = 0; i < 1000; i++) {
      searchParams.set(`a${i}`, `b${i}`);
    }

    var url = new URL("https://example.com");
    globalThis.url = url;
    url.search = searchParams.toString();

    const snapshot = Bun.generateHeapSnapshot();
    const parsed = parseHeapSnapshot(snapshot as InspectorSnapshot);
    const summariesList = Array.from(summarizeByType(parsed));
    const summariesMap = new Map(summariesList.map(summary => [summary.name, summary]));

    expect(summariesMap.get("URL")?.size).toBeGreaterThan(searchParams.toString().length);

    delete globalThis.url;
  });

  it("URLSearchParams", () => {
    const searchParams = new URLSearchParams();
    globalThis.searchParams = searchParams;
    const original = estimateShallowMemoryUsageOf(searchParams);
    for (let i = 0; i < 1000; i++) {
      searchParams.set(`a${i}`, `b${i}`);
    }
    const after = estimateShallowMemoryUsageOf(searchParams);
    expect(after).toBeGreaterThan(original + 1000 * 2);

    const snapshot = Bun.generateHeapSnapshot();
    const parsed = parseHeapSnapshot(snapshot as InspectorSnapshot);
    const summariesList = Array.from(summarizeByType(parsed));
    const summariesMap = new Map(summariesList.map(summary => [summary.name, summary]));

    expect(summariesMap.get("URLSearchParams")?.size).toBeGreaterThan(
      // toString() is greater because of the "?" and "&"
      [...searchParams.keys(), ...searchParams.values()].join("").length,
    );

    delete globalThis.searchParams;
  });

  it("Headers", () => {
    const headers = new Headers();
    const original = estimateShallowMemoryUsageOf(headers);
    for (let i = 0; i < 1000; i++) {
      headers.set(`a${i}`, `b${i}`);
    }
    const after = estimateShallowMemoryUsageOf(headers);
    expect(after).toBeGreaterThan(original + 1000 * 2);

    globalThis.headers = headers;

    const snapshot = Bun.generateHeapSnapshot();
    const parsed = parseHeapSnapshot(snapshot as InspectorSnapshot);
    const summariesList = Array.from(summarizeByType(parsed));
    const summariesMap = new Map(summariesList.map(summary => [summary.name, summary]));

    // Test that Headers includes the size of the strings
    expect(summariesMap.get("Headers")?.size).toBeGreaterThan([...headers.keys(), ...headers.values()].join("").length);

    delete globalThis.headers;
  });

  it("WebSocket + ServerWebSocket + Request", async () => {
    using server = Bun.serve({
      port: 0,
      websocket: {
        open(ws) {},
        drain(ws) {},
        message(ws, message) {
          const before = estimateShallowMemoryUsageOf(ws);
          ws.send(message);
          const after = estimateShallowMemoryUsageOf(ws);
          const bufferedAmount = ws.getBufferedAmount();
          if (bufferedAmount > 0) {
            expect(after).toBeGreaterThan(before + bufferedAmount);
          }
        },
      },

      fetch(req, server) {
        const before = estimateShallowMemoryUsageOf(req);
        server.upgrade(req);
        const after = estimateShallowMemoryUsageOf(req);

        // We detach the request context from the request object on upgrade.
        expect(after).toBeLessThan(before);

        return new Response("hello");
      },
    });
    const ws = new WebSocket(server.url);
    const original = estimateShallowMemoryUsageOf(ws);
    globalThis.ws = ws;

    const { promise, resolve } = Promise.withResolvers();
    ws.onopen = () => {
      // Send more than we can possibly send in a single message
      ws.send(Buffer.alloc(1024 * 128, "hello"));
    };
    ws.onmessage = event => {
      resolve(event.data);
    };
    await promise;

    const after = estimateShallowMemoryUsageOf(ws);
    expect(after).toBeGreaterThan(original + 1024 * 128);

    const snapshot = Bun.generateHeapSnapshot();
    const parsed = parseHeapSnapshot(snapshot as InspectorSnapshot);
    const summariesList = Array.from(summarizeByType(parsed));
    const summariesMap = new Map(summariesList.map(summary => [summary.name, summary]));

    expect(summariesMap.get("WebSocket")?.size).toBeGreaterThan(1024 * 128);

    delete globalThis.ws;
  });
});

describe("CommonJS Module cached slots are visible in heap snapshots", () => {
  it("reports children and _compile as property edges", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), path.join(__dirname, "commonjs-module-heap-snapshot-fixture.cjs")],
      env: bunEnv,
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    // Every WriteBarrier slot appendHidden'd in visitChildren needs a matching
    // analyzePropertyNameEdge, or it retains memory with no visible retainer path.
    // Without it these names still appear, but only as CustomGetterSetter accessor edges.
    const targetsByName = JSON.parse(stdout);
    expect(targetsByName["_compile"]).toContain("Function");
    expect(targetsByName["children"]).toContain("Array");
    expect(exitCode).toBe(0);
  });
});

it("console.takeHeapSnapshot() can be called repeatedly", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        for (let i = 0; i < 3; i++) {
          console.takeHeapSnapshot();
          Bun.gc(true);
        }
        console.error("OK");
      `,
    ],
    env: { ...bunEnv, BUN_JSC_validateExceptionChecks: "1" },
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("OK\n");
  expect(exitCode).toBe(0);
});

describe("the garbage collector counts the native memory", () => {
  const count = 250;
  const names = Array.from({ length: count }, (_, i) => `name${i}`);
  const pairs = names.map(name => [name, "value"] as [string, string]);
  const joined = (separator: string) => pairs.map(pair => pair.join("=")).join(separator);
  const [cookie, query, headers] = [joined("; "), joined("&"), new Headers(pairs)];
  const size = 256 * 1024;
  const bytes = Buffer.alloc(size, "a").fill("a=", 0, 2);
  const long = bytes.toString();
  const upload = Buffer.concat([
    Buffer.from(`--b\r\nContent-Disposition: form-data; name="file"; filename="a"\r\n\r\n`),
    bytes,
    Buffer.from("\r\n--b--\r\n"),
  ]);
  const parseForm: (input: string | Buffer, boundary?: string) => FormData = (FormData as any).from;

  function fill(list: any, method: string, ...rest: unknown[]) {
    for (const name of names) list[method](name, ...rest);
    return list;
  }

  it.each(
    Object.entries({
      "a CookieMap from a header": () => new Bun.CookieMap(cookie),
      "a CookieMap from pairs": () => new Bun.CookieMap(pairs),
      "a CookieMap after set()": () => fill(new Bun.CookieMap(), "set", "value"),
      "a CookieMap after delete()": () => fill(new Bun.CookieMap(), "delete"),
      "a FormData from a query": () => parseForm(query),
      "a FormData after append()": () => fill(new FormData(), "append", "value"),
      "a FormData after set()": () => fill(new FormData(), "set", "value"),
      "a copy of Headers": () => new Headers(headers),
      "Headers after append()": () => fill(new Headers(), "append", "value"),
      "Headers after set()": () => fill(new Headers(), "set", "value"),
    }),
  )("of %s", (_, create) => {
    const { allocated, kept } = extraMemoryOf(() => Array.from({ length: 4 }, () => create()));
    // An entry takes at least 16 bytes.
    expect(allocated).toBeGreaterThan(4 * count * 8);
    expect(kept).toBeGreaterThan(4 * count * 8);
  });

  it.each(
    Object.entries({
      "a parsed file that is read": () => parseForm(upload, "b").get("file"),
      "a parsed field that is read": () => parseForm(bytes).get("a"),
      "a parsed cookie that is read": () => new Bun.CookieMap(long).get("a"),
    }),
  )("of %s once", (_, create) => {
    expect(extraMemoryOf(create).allocated).toBeWithin(size * 0.75, size * 1.5);
  });

  it("but not the text that delete() or set() removed", () => {
    const { kept } = extraMemoryOf(() => {
      const [deleted, replaced] = [0, 1].map(() => [parseForm(bytes), new Bun.CookieMap(long)]);
      for (const list of deleted) list.delete("a");
      for (const list of replaced) list.set("a", "b");
      return [deleted, replaced];
    });
    expect(kept).toBeLessThan(size / 4);
  });

  it("but not the separators, or what script passed", () => {
    const [ampersands, semicolons] = [Buffer.alloc(size, "&"), Buffer.alloc(size, ";").toString()];
    const blob = new Blob([bytes]);
    const { kept } = extraMemoryOf(() => {
      const form = parseForm(ampersands);
      form.append("a", blob);
      form.append("b", long);
      return [form, new Bun.CookieMap(semicolons), new Bun.CookieMap({ long })];
    });
    expect(kept).toBeLessThan(size / 4);
  });

  it("but not again when Headers grow back", () => {
    const lists = Array.from({ length: 4 }, () => new Headers(headers));
    const { allocated } = extraMemoryOf(() => lists.map(it => fill(fill(it, "delete"), "set", "value")));
    expect(allocated).toBeLessThan(4 * count * 8);
  });
});
