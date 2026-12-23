// Runs alone: macOS checks new executables one at a time, and the `gh` and `bk` scripts below would wait behind those of other files.
import { afterAll, beforeAll, describe, expect, jest, spyOn, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { chmodSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { delimiter, dirname, join } from "node:path";
import { isPhaseGroupHeader } from "../../scripts/ci-log-phase.mjs";
import { fetchLog, parseLog } from "../../scripts/ci-slowest-tests";
import { entryOfProgram, parseLog as parseDurations } from "../../scripts/update-test-durations.mjs";

// Buildkite prefixes each line with an APC timestamp: ESC `_bk;t=<ms>` BEL.
const bk = (ts: number, body: string) => `\x1b_bk;t=${ts}\x07${body}`;
const gray = (s: string) => `\x1b[90m${s}\x1b[0m`;

describe("scripts/ci-slowest-tests.ts parseLog", () => {
  test("does not charge the parallel-safe phase to the last serial test", () => {
    // runner.node.ts prints serial headers via startGroup (`--- [N/M] path`)
    // and parallel-safe headers via plain console.log (`[N/M] path`). A regex
    // that insists on `--- ` treats the first parallel header as invisible and
    // the last serial test swallows the whole phase (79.5s observed for a
    // 4.8s test on build #79247).
    const log = [
      bk(1000, `--- ${gray("[1/6]")} test/a.test.ts`),
      bk(2000, "Ran 1 test across 1 file."),
      bk(2000, `--- ${gray("[2/6]")} test/last-serial.test.ts`),
      bk(6800, "Ran 1 test across 1 file."),
      bk(6800, `--- Running 3 parallel-safe tests (4-wide)`),
      bk(6801, `${gray("[3/6]")} test/js/node/test/parallel/p1.js`),
      bk(6803, `${gray("[4/6]")} test/js/node/test/parallel/p2.js`),
      bk(6810, `${gray("[5/6]")} test/js/node/test/parallel/p3.js`),
      bk(86800, `--- ${gray("[6/6]")} vendor/x/package.json`),
      bk(87000, `--- End`),
    ].join("\r\r\n");

    const out = parseLog(log);
    expect(out.get("test/last-serial.test.ts")).toBe(4800);
    // p3 is the last dispatch before an 80s tail; header-gap timing would
    // charge it 79_990 ms. Parallel-safe spans are clamped.
    expect(out.get("test/js/node/test/parallel/p3.js")).toBe(500);
    expect(out.get("test/a.test.ts")).toBe(1000);
    expect(out.get("vendor/x/package.json")).toBe(200);
  });

  test("sums retry attempts and normalizes Windows path separators", () => {
    const log = [
      bk(0, `--- ${gray("[1/2]")} test\\cli\\install\\flaky.test.ts`),
      bk(3000, `--- \x1b[33m[1/2] test\\cli\\install\\flaky.test.ts - code 1\x1b[0m`),
      bk(10000, `--- ${gray("[1/2]")} test\\cli\\install\\flaky.test.ts ${gray("[attempt #2]")}`),
      bk(14000, `--- ${gray("[2/2]")} test\\next.test.ts`),
      bk(15000, `--- End`),
    ].join("\n");

    const out = parseLog(log);
    // First attempt 3s + second attempt 4s; the retry backoff between the
    // failure label and attempt #2 is not the test's wall clock.
    expect(out.get("test/cli/install/flaky.test.ts")).toBe(7000);
    expect(out.get("test/next.test.ts")).toBe(1000);
  });

  test("closes the last serial test at the parallel-phase group header when no parallel headers follow", () => {
    // Shard with zero parallel-safe tests: the group header never prints, but
    // `--- End` still terminates the open span.
    const noParallel = [bk(100, `--- ${gray("[1/1]")} test/only.test.ts`), bk(900, `--- End`)].join("\n");
    expect(parseLog(noParallel).get("test/only.test.ts")).toBe(800);

    // Shard where the parallel phase prints its group header but (e.g. via a
    // filter) runs nothing: the open serial span must close there, not at the
    // next `[N/M]` header an arbitrary distance later.
    const emptyParallel = [
      bk(100, `--- ${gray("[1/2]")} test/last.test.ts`),
      bk(1100, `--- Running 0 parallel-safe tests (4-wide)`),
      bk(60000, `--- ${gray("[2/2]")} vendor/x/package.json`),
      bk(60100, `--- End`),
    ].join("\n");
    expect(parseLog(emptyParallel).get("test/last.test.ts")).toBe(1000);

    // Job killed mid-run: no `--- End`. The still-open span (usually the test
    // that caused the timeout) is charged to the last timestamp seen rather
    // than dropped, since it is exactly the file a slow-test report should
    // surface.
    const truncated = [
      bk(100, `--- ${gray("[1/2]")} test/fast.test.ts`),
      bk(300, `--- ${gray("[2/2]")} test/hung.test.ts`),
      bk(400, "bun test v1.4.0"),
      bk(600300, "still running..."),
    ].join("\n");
    expect(Object.fromEntries(parseLog(truncated))).toEqual({
      "test/fast.test.ts": 200,
      "test/hung.test.ts": 600000,
    });
  });

  test("does not charge the parallel-bucket phase to the preceding serial test", () => {
    // runParallelBucket opens a `--- [A-B/M] K files in parallel` group (not a
    // `[N/M]` header), runs one `bun test --parallel`, then prints a summary
    // `[N/M] <path> (X.XXs)` per file. The summary's inline timing is the only
    // usable per-file number; the APC timestamps on those lines are all the
    // moment the summary flushed. `--- napi prebuild: ...` is another
    // non-[N/M] startGroup that precedes the bucket on shards with native
    // addons.
    const log = [
      bk(0, `--- ${gray("[1/8]")} test/before.test.ts`),
      bk(61, `--- napi prebuild: 3 addon(s), 23.9s`),
      bk(61, `prebuild: 3 built`),
      bk(24000, `--- ${gray("[2-5/8]")} 4 files in parallel (3\u00d7)`),
      bk(24010, `bun test v1.4.0 3\u00d7 PARALLEL`),
      bk(83500, Buffer.alloc(50, ".").toString()),
      bk(84000, `${gray("[2/8]")} test/b.test.ts ${gray("(0.50s)")}`),
      bk(84000, `${gray("[3/8]")} test/c.test.ts ${gray("(1.25s)")}`),
      bk(84000, `${gray("[4/8]")} test/d.test.ts ${gray("(0.01s)")}`),
      bk(84001, `parallel bucket: retrying 1 failed file(s) one at a time`),
      bk(84010, `--- ${gray("[5/8]")} test/e.test.ts`),
      bk(84210, `--- ${gray("[6/8]")} test/after.test.ts`),
      bk(84310, `--- End`),
    ].join("\r\r\n");

    expect(Object.fromEntries(parseLog(log))).toEqual({
      "test/before.test.ts": 61,
      "test/b.test.ts": 500,
      "test/c.test.ts": 1250,
      "test/d.test.ts": 10,
      "test/e.test.ts": 200,
      "test/after.test.ts": 100,
    });
  });

  test("ignores stray `--- ` lines that are test output, not group headers", () => {
    // pipeTestStdout in runner.node.ts sanitises `--- ` in streamed test
    // output, but a chunk boundary can split the token and the coordinator/
    // retry-preview paths write raw. Seen in build #86086: a `bun patch` diff
    // inside `test/cli/install/bun-patch.test.ts`'s span and `--- ps ---`
    // from test/docker/index.ts inside the `test/package.json` span.
    const log = [
      bk(100, `--- ${gray("[1/3]")} test/package.json`),
      bk(150, `--- ps ---`),
      bk(160, `--- logs ---`),
      bk(1000, `--- ${gray("[2/3]")} test/cli/install/bun-patch.test.ts`),
      bk(1500, `diff --git a/index.js b/index.js`),
      bk(1500, `--- a/index.js`),
      bk(1500, `+++ b/index.js`),
      bk(12643, `--- ${gray("[3/3]")} test/next.test.ts`),
      bk(12743, `--- End`),
    ].join("\n");
    expect(Object.fromEntries(parseLog(log))).toEqual({
      "test/package.json": 900,
      "test/cli/install/bun-patch.test.ts": 11643,
      "test/next.test.ts": 100,
    });
  });
});

describe("phase-header boundary", () => {
  // Both log parsers share this allowlist (scripts/ci-log-phase.mjs); if
  // runner.node.ts grows a new phase between the serial tests and the next
  // `[N/M]` header, add it there and here.
  test.each([
    [true, `--- napi prebuild: 3 addon(s), 23.9s`],
    [true, `--- [52-257/829] 206 files in parallel (3\u00d7)`],
    [true, `--- Running 444 parallel-safe tests (3-wide)`],
    [true, `--- Running 217 programs compiled ahead of time (3-wide)`],
    [true, `--- Running 9 files that build many executables (3-wide)`],
    [true, `--- Disk and memory pressure`],
    [true, `--- End`],
    [true, `--- Summary`],
    [true, `--- Received SIGTERM, exiting...`],
    [false, `--- a/index.js`],
    [false, `--- ps ---`],
    [false, `--- logs ---`],
    [false, `------`],
    [false, `--- `],
    [false, `--- [52/829] test/a.test.ts`],
  ])("%p %s", (expected, body) => {
    expect(isPhaseGroupHeader(body)).toBe(expected);
  });
});

test("what .buildkite/update-test-durations.yml runs with node imports no TypeScript", () => {
  const root = join(import.meta.dir, "..", "..");
  const importsOf = (file: string): string[] =>
    [...readFileSync(file, "utf8").matchAll(/^import .* from "(\.[^"]+)";$/gm)].flatMap(([, path]) => {
      const imported = join(dirname(file), path);
      return /\.m?ts$/.test(imported) ? [imported] : [imported, ...importsOf(imported)];
    });
  const commands = readFileSync(join(root, ".buildkite", "update-test-durations.yml"), "utf8");
  const scripts = [...commands.matchAll(/^ +node (scripts\/\S+)/gm)].map(([, script]) => script);
  expect(scripts).toContain("scripts/update-parallel-allowlist.mjs");
  expect(scripts.filter(script => importsOf(join(root, script)).some(file => /\.m?ts$/.test(file)))).toEqual([]);
});

describe("scripts/update-test-durations.mjs parseLog", () => {
  test("does not charge napi prebuild or the parallel-bucket phase to the preceding serial test", () => {
    const log = [
      bk(0, `--- ${gray("[1/8]")} test/before.test.ts`),
      bk(61, `--- napi prebuild: 3 addon(s), 23.9s`),
      bk(24000, `--- ${gray("[2-5/8]")} 4 files in parallel (3\u00d7)`),
      bk(84000, `${gray("[2/8]")} test/b.test.ts ${gray("(0.50s)")}`),
      bk(84000, `${gray("[3/8]")} test/c.test.ts ${gray("(1.25s)")}`),
      bk(84010, `--- ${gray("[4/8]")} test/cli/install/bun-patch.test.ts`),
      bk(84500, `--- a/index.js`),
      bk(95653, `--- Running 2 parallel-safe tests (4-wide)`),
      bk(95654, `${gray("[5/8]")} test/js/node/test/parallel/p1.js`),
      bk(95657, `${gray("[6/8]")} test/js/node/test/parallel/p2.js`),
      bk(98000, `--- End`),
    ].join("\r\r\n");

    // parseDurations returns [path, ms][]; multiple entries per path are
    // median'd downstream so we can compare raw output.
    expect(parseDurations(log)).toEqual([
      ["test/before.test.ts", 61],
      ["test/b.test.ts", 500],
      ["test/c.test.ts", 1250],
      ["test/cli/install/bun-patch.test.ts", 11643],
      ["test/js/node/test/parallel/p1.js", 3],
      ["test/js/node/test/parallel/p2.js", 500],
    ]);
  });

  test("does not charge the programs compiled ahead of time to the preceding test, and times them by what they say", () => {
    // A program's line says what it took: its own build or its share of one, and its run.
    const log = [
      bk(0, `--- ${gray("[1/5]")} test/last-serial.test.ts`),
      bk(700, `--- Running 3 programs compiled ahead of time (4-wide)`),
      bk(90000, `${gray("[2/5]")} test/aot/parallel/a.ts ${gray("(compile 1400 ms, run 14 ms)")}`),
      bk(90001, `${gray("[3/5]")} test/aot/parallel/b/main.ts ${gray("(compile 2990 ms, run 9 ms)")}`),
      bk(90002, `${gray("[4/5]")} test/aot/parallel/workers/c.mjs ${gray("(compile 9400 ms, run 310 ms)")}`),
      bk(90100, `--- ${gray("[5/5]")} vendor/x/package.json`),
      bk(90300, `--- End`),
    ].join("\r\r\n");

    expect(parseDurations(log)).toEqual([
      ["test/last-serial.test.ts", 700],
      ["test/aot/parallel/a.ts", 1414],
      ["test/aot/parallel/b/main.ts", 2999],
      ["test/aot/parallel/workers/c.mjs", 9710],
      ["vendor/x/package.json", 200],
    ]);
    expect(Object.fromEntries(parseLog(log))).toEqual({
      "test/last-serial.test.ts": 700,
      "vendor/x/package.json": 200,
    });
  });

  test("a program compiled ahead of time has an entry once it took long, and keeps it", () => {
    expect(entryOfProgram({ default: 400, asan: 2100 }, undefined)).toBeUndefined();
    expect(entryOfProgram({ default: 900, asan: 4000 }, undefined)).toEqual({ default: 900, asan: 4000 });
    // It shares a build since it has the entry, and takes little there.
    expect(entryOfProgram({ default: 300, asan: 1200 }, { default: 900 })).toEqual({ default: 900 });
  });
});

describe("scripts/ci-slowest-tests.ts fetchLog", () => {
  type Answer = (socket: Socket) => void;
  const respond =
    (status: number, body: string): Answer =>
    socket =>
      socket.end(`HTTP/1.1 ${status} Status\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`);
  const theLog = respond(200, "the log");
  // The 429 that api.buildkite.com sent on 2026-12-15. It has no Retry-After: the wait is `reset` in the body.
  const refused = (reset: unknown) =>
    respond(
      429,
      JSON.stringify({
        message: `You have exceeded your rest API rate limit. Please wait ${reset} seconds before making more requests.`,
        scope: "rest",
        limit: 200,
        current: 200,
        reset,
      }),
    );
  const dropped: Answer = socket => socket.destroy();
  const droppedInBody: Answer = socket =>
    socket.write("HTTP/1.1 200 OK\r\nContent-Length: 7\r\n\r\nthe", () => socket.destroy());

  // Asks fetchLog for the log of job `a`. A raw TCP server stands in for api.buildkite.com, because Bun.serve does
  // not drop a connection on request. Request N gets answers[N - 1], and each later request gets the last answer.
  // The waits run on the fake clock, so no test waits for real. The requests are real.
  async function download(
    answers: Answer[],
    {
      deadlineMs = 180_000,
      files = {},
      cacheDir = "",
    }: { deadlineMs?: number; files?: Parameters<typeof tempDir>[1]; cacheDir?: string } = {},
  ) {
    let requests = 0;
    const server = createServer(socket => {
      socket.on("error", () => {});
      socket.once("data", head => {
        const hasToken = /^Authorization: Bearer secret\r$/im.test(String(head));
        (hasToken ? answers[Math.min(++requests, answers.length) - 1] : respond(401, ""))(socket);
      });
    });
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/log.txt`;
    using dir = tempDir("ci-slowest-cache", files);
    const cache = join(String(dir), cacheDir);
    const lines: string[] = [];
    using stderr = spyOn(console, "error").mockImplementation(
      line => void lines.push(line.replaceAll(url, "<url>").replaceAll(cache, "<cache>")),
    );
    jest.useFakeTimers();
    try {
      const start = Date.now();
      let result: { log: string } | { error: string } | undefined;
      fetchLog({ id: "a", raw_log_url: url }, cache, "secret", start + deadlineMs).then(
        log => (result = { log }),
        // The code of a system error, which does not change with the wording of its message.
        error => (result = { error: error.code ?? error.message.replace(url, "<url>") }),
      );
      while (!result) {
        await new Promise(resolve => setImmediate(resolve));
        jest.advanceTimersToNextTimer();
      }
      return {
        ...result,
        requests,
        waitedMs: Date.now() - start,
        waits: lines,
        cached: Object.fromEntries(
          (existsSync(cache) ? readdirSync(cache, { withFileTypes: true }) : [])
            .filter(entry => entry.isFile())
            .map(entry => [entry.name, readFileSync(join(cache, entry.name), "utf8")]),
        ),
      };
    } finally {
      jest.useRealTimers();
      server.close();
    }
  }

  test("waits the `reset` of each 429 and one second, then asks again", async () => {
    expect(await download([refused(42), refused(0), theLog])).toEqual({
      log: "the log",
      requests: 3,
      waitedMs: 43_000 + 1000,
      waits: ["  waiting 43s to ask again for a: 429 <url>", "  waiting 1s to ask again for a: 429 <url>"],
      cached: { "a.log": "the log" },
    });
  });

  test.each<[string, Answer]>([
    ["a connection that drops before the response", dropped],
    ["a connection that drops inside the body", droppedInBody],
    ["a 500", respond(500, "")],
    ["a 503", respond(503, "<html>Service Unavailable</html>")],
    ["a 429 with a body that is not JSON", respond(429, "Too Many Requests")],
    ["a 429 with no `reset`", respond(429, JSON.stringify({ message: "slow down" }))],
    ["a 429 with a `reset` that is not a number", refused("42")],
    ["a 429 with a negative `reset`", refused(-1)],
    ["a 429 with `null` as its body", respond(429, "null")],
  ])("%s is asked again after 1 s, then after 2 s", async (_, failing) => {
    expect(await download([failing, failing, theLog])).toMatchObject({
      log: "the log",
      requests: 3,
      waitedMs: 1000 + 2000,
      cached: { "a.log": "the log" },
    });
  });

  test("the wait after a failure does not come from the failure before it", async () => {
    const { waits, ...rest } = await download([refused(9), dropped, theLog]);
    expect(rest).toEqual({ log: "the log", requests: 3, waitedMs: 10_000 + 2000, cached: { "a.log": "the log" } });
    expect(waits).toEqual([
      "  waiting 10s to ask again for a: 429 <url>",
      expect.stringMatching(/^  waiting 2s to ask again for a: ECONNRESET\b/),
    ]);
  });

  test.each<[string, Answer, string, number]>([
    ["a 503", respond(503, ""), "503 <url>", 7000],
    ["a 429", refused(9), "429 <url>", 30_000],
    ["a connection that drops before the response", dropped, "ECONNRESET", 7000],
    ["a connection that drops inside the body", droppedInBody, "ECONNRESET", 7000],
  ])("gives up on %s after 4 requests", async (_, failing, error, waitedMs) => {
    expect(await download([failing])).toMatchObject({ error, requests: 4, waitedMs, cached: {} });
  });

  test("backs off 1 s, 2 s and 4 s, and the last failure is the error", async () => {
    expect(await download([respond(502, ""), respond(502, ""), respond(502, ""), respond(503, "")])).toEqual({
      error: "503 <url>",
      requests: 4,
      waitedMs: 7000,
      waits: [
        "  waiting 1s to ask again for a: 502 <url>",
        "  waiting 2s to ask again for a: 502 <url>",
        "  waiting 4s to ask again for a: 502 <url>",
      ],
      cached: {},
    });
  });

  test.each<[string, Answer, string]>([
    ["a 404", respond(404, JSON.stringify({ message: "Not Found" })), "404 <url>"],
    ["a 401", respond(401, ""), "401 <url>"],
    ["a 499", respond(499, ""), "499 <url>"],
    ["a response that is not HTTP", socket => socket.end("NOT-HTTP/1.1 200 OK\r\n\r\n"), "Malformed_HTTP_Response"],
  ])("%s is final", async (_, failing, error) => {
    expect(await download([failing, theLog])).toEqual({ error, requests: 1, waitedMs: 0, waits: [], cached: {} });
  });

  test("does not start a wait that ends after the deadline", async () => {
    // Each wait is 60 s. The third would end 180 s after the start.
    expect(await download([refused(59)], { deadlineMs: 179_999 })).toEqual({
      error: "429 <url>",
      requests: 3,
      waitedMs: 120_000,
      waits: [
        "  waiting 60s to ask again for a: 429 <url>",
        "  waiting 60s to ask again for a: 429 <url>",
        "  no time left to wait 60s for a",
      ],
      cached: {},
    });
    expect(await download([refused(59), refused(59), refused(59), theLog], { deadlineMs: 180_000 })).toMatchObject({
      log: "the log",
      requests: 4,
      waitedMs: 180_000,
    });
  });

  test("does not ask for a log that is in the cache", async () => {
    expect(await download([respond(500, "")], { files: { "a.log": "the cached log" } })).toEqual({
      log: "the cached log",
      requests: 0,
      waitedMs: 0,
      waits: [],
      cached: { "a.log": "the cached log" },
    });
  });

  test.each<[string, Parameters<typeof download>[1], RegExp]>([
    [
      "a cache that cannot be written",
      { cacheDir: "no-such-folder" },
      /^  failed to cache <cache>[\\/]a\.log: ENOENT\b/,
    ],
    [
      // A folder is where the log is written first, so the write fails, and so does the removal of what it left.
      "a cache write that cannot be undone",
      { files: { [`a.log.${process.pid}.partial`]: { "in-the-way": "" } } },
      /^  failed to cache <cache>[\\/]a\.log: E[A-Z]+\b/,
    ],
  ])("%s costs a warning, not the log", async (_, options, warning) => {
    expect(await download([theLog], options)).toEqual({
      log: "the log",
      requests: 1,
      waitedMs: 0,
      waits: [expect.stringMatching(warning)],
      cached: {},
    });
  });
});

// `gh` and `bk` are shell scripts on PATH that print canned JSON. Windows does not run them.
describe.skipIf(isWindows)("bun scripts/ci-slowest-tests.ts", () => {
  const script = join(import.meta.dir, "../../scripts/ci-slowest-tests.ts");
  const logOf = (job: string, padding = "") =>
    new Response(
      [bk(0, `--- [1/1] test/${job}.test.ts`), padding, bk(job === "a" ? 2000 : 3000, "--- End")].join("\n"),
    );
  const notFound = () => Response.json({ message: "Not Found" }, { status: 404 });
  const refused = (reset: number) => Response.json({ scope: "rest", limit: 200, current: 200, reset }, { status: 429 });
  const a = { file: "test/a.test.ts", maxMs: 2000, maxPlat: "debian 13 x64" };
  const b = { file: "test/b.test.ts", maxMs: 3000, maxPlat: "darwin 14 aarch64" };
  const twoJobs = { a: ":debian: 13 x64", b: ":darwin: 14 aarch64" };
  const errorAndNote = (build: number, missing: string, args: string) => [
    `error: no table for build #${build}: ${missing}`,
    `note: the \`failed\` lines above say why. To download only the missing logs, run \`bun run ci:slowest ${args}\` again`,
  ];

  let bin: ReturnType<typeof tempDir>;
  beforeAll(() => {
    bin = tempDir("ci-slowest-bin", {
      // `gh pr list --state merged ...`
      "gh": `#!/bin/sh\necho '[{"number":7,"headRefName":"a-branch"}]'\n`,
      // `bk build list --branch <branch>` and `bk build view <number>`
      "bk": `#!/bin/sh\nif [ "$2" = list ]; then printf '[%s]' "$(cat "$BK_BUILD")"; else cat "$BK_BUILD"; fi\n`,
      // Preloaded into the script: its clock stands still, and a sleep moves the clock on at once.
      "clock.ts": `let now = Date.now();\nDate.now = () => now;\nBun.sleep = async ms => void (now += ms);\n`,
    });
    chmodSync(join(String(bin), "gh"), 0o755);
    chmodSync(join(String(bin), "bk"), 0o755);
  });
  afterAll(() => bin[Symbol.dispose]());

  // Build `number` with one test-bun job for each entry of `platforms`, and a server that stands in for
  // api.buildkite.com. `respond` answers request `n` (from 1) for the log of `job`.
  function build(
    number: number,
    platforms: Record<string, string>,
    respond: (job: string, n: number) => Response | Promise<Response>,
  ) {
    const requests: Record<string, number> = {};
    const requested: string[] = [];
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const job = new URL(req.url).pathname.slice(1);
        requested.push(job);
        if (req.headers.get("authorization") !== "Bearer secret") return new Response("", { status: 401 });
        return respond(job, (requests[job] = (requests[job] ?? 0) + 1));
      },
    });
    const jobs = Object.entries(platforms).map(([id, platform]) => ({
      id,
      name: `${platform} - test-bun`,
      raw_log_url: `${server.url}${id}`,
      started_at: "2026-12-15T07:00:00.000Z",
      finished_at: "2026-12-15T07:10:00.000Z",
    }));
    const dir = tempDir("ci-slowest-build", {
      "build.json": JSON.stringify({ number, state: "passed", finished_at: "2026-12-15T07:10:00.000Z", jobs }),
    });
    // `clock`: with the clock that stands still. `fileBlocks`: with this limit on the size of a file it writes.
    async function run(args: string[], { clock = false, fileBlocks = 0 } = {}) {
      await using proc = Bun.spawn({
        cmd: [
          ...(fileBlocks ? ["sh", "-c", `ulimit -f ${fileBlocks} && exec "$@"`, "sh"] : []),
          bunExe(),
          ...(clock ? ["--preload", join(String(bin), "clock.ts")] : []),
          script,
          ...args,
        ],
        env: {
          ...bunEnv,
          PATH: String(bin) + delimiter + bunEnv.PATH,
          BK_BUILD: join(String(dir), "build.json"),
          // The script keeps its log cache under os.tmpdir().
          TMPDIR: String(dir),
          BUILDKITE_TOKEN: "secret",
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return {
        stdout,
        // What the script says about the logs, sorted: the order of the jobs changes from run to run.
        stderr: stderr
          .replaceAll(String(server.url), "<api>/")
          .replaceAll(String(dir), "<tmp>")
          .split("\n")
          .filter(line => /^(error|note|  failed|  waiting|  no time left|  \d+\/\d+ logs)/.test(line))
          .sort(),
        exitCode,
        requested: requested.splice(0).sort(),
        cached: readdirSync(join(String(dir), `bun-ci-logs-${number}`)).sort(),
      };
    }
    return { run, [Symbol.asyncDispose]: async () => (await server.stop(true), dir[Symbol.dispose]()) };
  }

  test.concurrent.each<[string, string[], string]>([
    ["--json", ["1234", "--json"], JSON.stringify({ build: "1234", count: 2, top: [b, a] }, null, 2) + "\n"],
    [
      "TSV and a row limit",
      ["1234", "1"],
      "rank\tseconds\tfile\tslowest_platform\n1\t3.00\ttest/b.test.ts\tdarwin 14 aarch64\n",
    ],
  ])("a log that fails: no table and exit 1, and the next run asks only for that log (%s)", async (_, args, table) => {
    await using build1234 = build(1234, twoJobs, (job, n) => (job === "b" && n === 1 ? notFound() : logOf(job)));

    expect(await build1234.run(args)).toEqual({
      stdout: "",
      stderr: [
        "  failed b: 404 <api>/b",
        ...errorAndNote(1234, "1 of 2 job logs missing (darwin 14 aarch64)", args.join(" ")),
      ],
      exitCode: 1,
      requested: ["a", "b"],
      cached: ["a.log"],
    });
    expect(await build1234.run(args)).toEqual({
      stdout: table,
      stderr: ["  2/2 logs"],
      exitCode: 0,
      requested: ["b"],
      cached: ["a.log", "b.log"],
    });
  });

  test.concurrent("names the build that it picked in the command to run again", async () => {
    await using build777 = build(777, twoJobs, job => (job === "b" ? notFound() : logOf(job)));

    expect(await build777.run(["--json"])).toEqual({
      stdout: "",
      stderr: [
        "  failed b: 404 <api>/b",
        ...errorAndNote(777, "1 of 2 job logs missing (darwin 14 aarch64)", "777 --json"),
      ],
      exitCode: 1,
      requested: ["a", "b"],
      cached: ["a.log"],
    });
  });

  test.concurrent("counts the logs that fail, and names each of their platforms once", async () => {
    const platforms = {
      a: ":debian: 13 x64",
      b: ":windows: 2019 x64",
      c: ":darwin: 14 aarch64",
      d: ":windows: 2019 x64",
    };
    await using build1234 = build(1234, platforms, job => (job === "a" ? logOf(job) : notFound()));

    expect(await build1234.run(["1234"])).toEqual({
      stdout: "",
      stderr: [
        "  failed b: 404 <api>/b",
        "  failed c: 404 <api>/c",
        "  failed d: 404 <api>/d",
        ...errorAndNote(1234, "3 of 4 job logs missing (darwin 14 aarch64, windows 2019 x64)", "1234"),
      ],
      exitCode: 1,
      requested: ["a", "b", "c", "d"],
      cached: ["a.log"],
    });
  });

  test.concurrent("goes on with the other jobs after a log fails", async () => {
    // 16 downloads run at a time. Each of them fails, and then one of them has to take the last job.
    const failing = Array.from({ length: 16 }, (_, i) => `f${i}`);
    const platforms = Object.fromEntries([...failing, "z"].map(job => [job, ":debian: 13 x64"]));
    await using build1234 = build(1234, platforms, job => (job === "z" ? logOf(job) : notFound()));

    expect(await build1234.run(["1234"])).toMatchObject({
      stdout: "",
      stderr: expect.arrayContaining(errorAndNote(1234, "16 of 17 job logs missing (debian 13 x64)", "1234")),
      exitCode: 1,
      requested: [...failing, "z"].sort(),
      cached: ["z.log"],
    });
  });

  // The clock of these runs stands still and a sleep moves it on at once, so they wait for no real time.
  test.concurrent.each<[string, number, Awaited<ReturnType<ReturnType<typeof build>["run"]>>]>([
    [
      "waits for a 429 when the wait ends 150 s after the start",
      149,
      {
        stdout: JSON.stringify({ build: "1234", count: 2, top: [b, a] }, null, 2) + "\n",
        stderr: ["  2/2 logs", "  waiting 150s to ask again for b: 429 <api>/b"],
        exitCode: 0,
        requested: ["a", "b", "b"],
        cached: ["a.log", "b.log"],
      },
    ],
    [
      "does not wait for a 429 when the wait ends 151 s after the start",
      150,
      {
        stdout: "",
        stderr: [
          "  failed b: 429 <api>/b",
          "  no time left to wait 151s for b",
          ...errorAndNote(1234, "1 of 2 job logs missing (darwin 14 aarch64)", "1234 --json"),
        ],
        exitCode: 1,
        requested: ["a", "b"],
        cached: ["a.log"],
      },
    ],
  ])("%s", async (_, reset, expected) => {
    await using build1234 = build(1234, twoJobs, (job, n) => (job === "b" && n === 1 ? refused(reset) : logOf(job)));

    expect(await build1234.run(["1234", "--json"], { clock: true })).toEqual(expected);
  });

  test.concurrent("the deadline is of the run, not of each job", async () => {
    // 16 downloads run at a time, so job `z` starts after one of the first 16 ends. The first of them waits 100 s,
    // and the server holds the other 15 until that wait is over. So `z` starts 100 s into the run.
    const held = Array.from({ length: 15 }, (_, i) => `h${i}`);
    const platforms = Object.fromEntries(
      ["a", ...held, "z"].map(job => [job, `:${job === "z" ? "darwin" : "debian"}: 13 x64`]),
    );
    const waitIsOver = Promise.withResolvers<void>();
    await using build1234 = build(1234, platforms, async (job, n) => {
      if (job === "a" && n === 2) waitIsOver.resolve();
      if ((job === "a" || job === "z") && n === 1) return refused(99);
      if (job !== "a") await waitIsOver.promise;
      return logOf(job);
    });

    expect(await build1234.run(["1234"], { clock: true })).toEqual({
      stdout: "",
      stderr: [
        "  failed z: 429 <api>/z",
        "  no time left to wait 100s for z",
        "  waiting 100s to ask again for a: 429 <api>/a",
        ...errorAndNote(1234, "1 of 17 job logs missing (darwin 13 x64)", "1234"),
      ],
      exitCode: 1,
      requested: ["a", "a", ...held, "z"].sort(),
      cached: ["a.log", ...held.map(job => `${job}.log`)].sort(),
    });
  });

  test.concurrent(
    "a log that the cache cannot hold is in the table, and is not left in the cache cut short",
    async () => {
      // With a limit of 16 blocks the write of the second log stops after 8 KB (or 16 KB, by the shell).
      const padding = Buffer.alloc(64 * 1024, "x").toString();
      await using build1234 = build(1234, twoJobs, job => logOf(job, job === "b" ? padding : ""));
      const table =
        "rank\tseconds\tfile\tslowest_platform\n1\t3.00\ttest/b.test.ts\tdarwin 14 aarch64\n2\t2.00\ttest/a.test.ts\tdebian 13 x64\n";

      expect(await build1234.run(["1234"], { fileBlocks: 16 })).toEqual({
        stdout: table,
        stderr: ["  2/2 logs", expect.stringMatching(/^  failed to cache <tmp>\/bun-ci-logs-1234\/b\.log: EFBIG\b/)],
        exitCode: 0,
        requested: ["a", "b"],
        cached: ["a.log"],
      });
      expect(await build1234.run(["1234"])).toEqual({
        stdout: table,
        stderr: ["  2/2 logs"],
        exitCode: 0,
        requested: ["b"],
        cached: ["a.log", "b.log"],
      });
    },
  );
});
