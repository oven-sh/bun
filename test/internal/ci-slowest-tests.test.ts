// Runs alone: macOS checks new executables one at a time, and the `gh` and `bk` scripts below would wait behind those of other files.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { chmodSync, readFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { isPhaseGroupHeader } from "../../scripts/ci-log-phase.mjs";
import { judgeBuild, parseLog, pickBuild, type BkBuild, type BkJob } from "../../scripts/ci-slowest-tests";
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

// Jobs and builds as `bk build list` and `bk build view` print them. `bk`
// leaves `started_at` out of a job that never started.
const testJob = (id: string, fields: object = {}) => ({
  id,
  name: ":debian: 13 x64 - test-bun",
  raw_log_url: `https://buildkite.invalid/${id}/log.txt`,
  retried: false,
  ...fields,
});
const started = (id: string, fields: object = {}) =>
  testJob(id, {
    state: "passed",
    started_at: "2026-12-13T04:27:34.488Z",
    finished_at: "2026-12-13T04:38:50.793Z",
    ...fields,
  });
const neverStarted = (id: string) => testJob(id, { state: "waiting_failed" });
const build = (number: number, state: string, jobs: BkJob[], fields: object = {}): BkBuild => ({
  number,
  state,
  finished_at: "2026-12-13T04:38:51.000Z",
  jobs,
  ...fields,
});
// Build #147959: a PR that only changes mordant files uploads no test step.
const manualStep = { id: "eyes", type: "manual", label: ":eyes:", state: "broken" };
const untested = build(147959, "passed", [manualStep, started("pipeline", { name: ":pipeline:" })]);
// Build #127137: the build-bun jobs failed, so no test-bun job started.
const noneStarted = build(127137, "failed", [neverStarted("a"), neverStarted("b")]);
const oneMissing = build(127153, "failed", [started("a"), neverStarted("b")]);
const complete = build(147904, "passed", [started("c")]);

describe("scripts/ci-slowest-tests.ts judgeBuild", () => {
  test("keeps the test-bun jobs that started, and counts the ones that did not", () => {
    const ran = started("a", { state: "failed" });
    // parseLog reads the partial log of a job that was killed while it ran.
    const killedMidRun = started("b", { state: "canceled" });
    const jobs = [
      ran,
      killedMidRun,
      neverStarted("c"),
      // No agent took the job: it has a `finished_at` and no `started_at`.
      testJob("d", { state: "expired", finished_at: "2026-10-17T05:05:25.587Z" }),
      testJob("e", { state: "scheduled", started_at: null }),
      started("f", { retried: true }),
      started("g", { name: ":linux: x64 - build-bun" }),
      started("h", { raw_log_url: undefined }),
      manualStep,
    ];
    expect(judgeBuild(build(148043, "canceled", jobs))).toEqual({
      number: "148043",
      state: "canceled",
      jobs: [ran, killedMidRun],
      neverStarted: 3,
    });
    expect(judgeBuild(untested)).toEqual({ number: "147959", state: "passed", jobs: [], neverStarted: 0 });
    expect(judgeBuild(noneStarted)).toEqual({ number: "127137", state: "failed", jobs: [], neverStarted: 2 });
  });
});

describe("scripts/ci-slowest-tests.ts pickBuild", () => {
  const ran = (state: string, fields?: object) => build(3, state, [started("a")], fields);

  test.each<[string, BkBuild[], string | undefined]>([
    ["a finished build with only `:eyes:` and `:pipeline:` jobs is skipped", [untested], undefined],
    ["a finished build with test-bun jobs is picked", [complete], "147904"],
    ["a newer no-test build in front of an older full build yields the older build", [untested, complete], "147904"],
    ["a canceled build is skipped", [ran("canceled"), complete], "147904"],
    ["a running build is skipped", [ran("running"), complete], "147904"],
    ["a build that has not finished is skipped", [ran("passed", { finished_at: null }), complete], "147904"],
    ["a build in which no test-bun job started is skipped", [noneStarted, complete], "147904"],
    ["a build in which one test-bun job never started is skipped", [oneMissing, complete], "147904"],
    ["a failed build is picked: its jobs still ran", [ran("failed"), complete], "3"],
    ["the newest complete build is picked", [complete, ran("passed")], "147904"],
    ["a branch with no complete build gives no pick", [oneMissing, noneStarted, untested], undefined],
    ["no build gives no pick", [], undefined],
  ])("%s", (_, builds, number) => {
    expect(pickBuild(builds)?.number).toBe(number);
  });

  test("returns the build as judgeBuild does", () => {
    expect(pickBuild([untested, complete])).toEqual(judgeBuild(complete));
  });
});

// `gh` and `bk` are shell scripts on PATH that print canned JSON. Windows does not run them.
describe.skipIf(isWindows)("bun scripts/ci-slowest-tests.ts --json", () => {
  const script = join(import.meta.dir, "../../scripts/ci-slowest-tests.ts");
  // Every run shares one pair of stand-ins. They log their arguments to $CANNED/calls and print a file of $CANNED.
  let bin: ReturnType<typeof tempDir> | undefined;
  beforeAll(() => {
    bin = tempDir("ci-slowest-bin", {
      "gh": `#!/bin/sh\necho "gh $*" >> "$CANNED/calls"\ncat "$CANNED/merged.json"\n`,
      "bk": [
        "#!/bin/sh",
        'echo "bk $*" >> "$CANNED/calls"',
        'case "$2" in',
        '  list) cat "$CANNED/list-$4.json" 2>/dev/null || { echo "Error: not logged in" >&2; exit 1; } ;;',
        '  view) cat "$CANNED/view.json" ;;',
        "esac",
        "",
      ].join("\n"),
    });
    for (const name of ["gh", "bk"]) chmodSync(join(String(bin), name), 0o755);
  });
  afterAll(() => bin?.[Symbol.dispose]());

  type Canned = {
    // The answer of `bk build list --branch <branch>` for each merged PR, in the order of `gh pr list`. null: it fails.
    lists?: Record<string, BkBuild[] | null>;
    view?: BkBuild;
    // The jobs that are in their setup step, or ended there. The log of every other job names one test file.
    inSetup?: string[];
    // Where the script keeps its log cache. A temporary directory of this run by default.
    tmp?: string;
  };

  async function run(args: string[], { lists = {}, view, inSetup = [], tmp }: Canned) {
    const requested: string[] = [];
    await using server = Bun.serve({
      port: 0,
      fetch(req) {
        const job = new URL(req.url).pathname.slice(1);
        requested.push(job);
        const file = inSetup.includes(job) ? "test/package.json" : `test/${job}.test.ts`;
        return new Response([bk(0, `--- [1/1] ${file}`), bk(2000, "--- End")].join("\n"));
      },
    });
    const served = (build: BkBuild) => ({
      ...build,
      jobs: build.jobs?.map(job => (job.raw_log_url ? { ...job, raw_log_url: `${server.url}${job.id}` } : job)),
    });
    using dir = tempDir("ci-slowest", {
      "calls": "",
      "merged.json": JSON.stringify(Object.keys(lists).map((headRefName, i) => ({ number: 50600 - i, headRefName }))),
      ...(view && { "view.json": JSON.stringify(served(view)) }),
      ...Object.fromEntries(
        Object.entries(lists).flatMap(([branch, builds]) =>
          builds ? [[`list-${branch}.json`, JSON.stringify(builds.map(served))]] : [],
        ),
      ),
    });
    tmp ??= join(String(dir), "tmp");
    await using proc = Bun.spawn({
      cmd: [bunExe(), script, ...args, "--json"],
      env: {
        ...bunEnv,
        PATH: String(bin) + delimiter + bunEnv.PATH,
        CANNED: String(dir),
        // The script keeps its log cache under os.tmpdir().
        TMPDIR: tmp,
        BUILDKITE_TOKEN: "token",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return {
      stdout: stdout && JSON.parse(stdout),
      // Every line but the progress lines of a run that goes well.
      stderr: stderr
        .replaceAll(tmp, "<tmp>")
        .split("\n")
        .filter(line => line && !/^(no build given|  1\/1 logs$|1 unique entries|logs cached at )/.test(line)),
      exitCode,
      calls: readFileSync(join(String(dir), "calls"), "utf8")
        .split("\n")
        .filter(Boolean),
      requested,
    };
  }

  const top = (job: string) => [{ file: `test/${job}.test.ts`, maxMs: 2000, maxPlat: "debian 13 x64" }];
  const ghPrList = "gh pr list --state merged --limit 20 --json number,headRefName";

  test.concurrent("auto-pick: passes over a partial and an untested build, and stops at a complete one", async () => {
    const lists = {
      "one-missing": [oneMissing],
      "mordant-only": [untested],
      "ran-tests": [complete],
      "later": [complete],
    };
    expect(await run([], { lists })).toEqual({
      stdout: { build: "147904", count: 1, top: top("c") },
      stderr: [
        "  using build #147904 (PR #50598, ran-tests, state=passed)",
        "build #147904: 1 test-bun jobs across 1 platforms",
      ],
      exitCode: 0,
      // The jobs come with `bk build list`: no `bk build view`. The fourth branch is not listed.
      calls: [
        ghPrList,
        "bk build list --branch one-missing",
        "bk build list --branch mordant-only",
        "bk build list --branch ran-tests",
      ],
      requested: ["c"],
    });
  });

  test.concurrent("auto-pick with no complete build: exit 1, nothing on stdout", async () => {
    expect(await run([], { lists: { "one-missing": [oneMissing], "mordant-only": [untested] } })).toEqual({
      stdout: "",
      stderr: [
        "error: no finished build in which every test-bun job started among the last 2 merged PRs",
        "note: pass a build number to report on that build",
      ],
      exitCode: 1,
      calls: [ghPrList, "bk build list --branch one-missing", "bk build list --branch mordant-only"],
      requested: [],
    });
  });

  test.concurrent("auto-pick when `bk build list` fails: says so, exit 1, nothing on stdout", async () => {
    expect(await run([], { lists: { "one-missing": null, "mordant-only": null } })).toEqual({
      stdout: "",
      stderr: [
        "  failed to list the builds of one-missing: Error: not logged in",
        "  failed to list the builds of mordant-only: Error: not logged in",
        "error: no finished build in which every test-bun job started among the last 2 merged PRs: `bk build list` failed for 2 of them",
        "note: each failed call has its error on a line above",
      ],
      exitCode: 1,
      calls: [ghPrList, "bk build list --branch one-missing", "bk build list --branch mordant-only"],
      requested: [],
    });
  });

  test.concurrent.each([
    ["no test-bun job", untested, "error: build #147959 (state=passed) has no test timings: it has no test-bun job"],
    [
      "test-bun jobs that never started",
      noneStarted,
      "error: build #127137 (state=failed) has no test timings: none of its 2 test-bun jobs started",
    ],
  ])("a build number with %s: exit 1, nothing on stdout, no log requested", async (_, view, error) => {
    expect(await run([String(view.number)], { view })).toEqual({
      stdout: "",
      stderr: [error, "note: pass another build number, or none to pick a recent merged-PR build"],
      exitCode: 1,
      calls: [`bk build view ${view.number}`],
      requested: [],
    });
  });

  test.concurrent("a build number of a canceled build: reports from the jobs that started", async () => {
    expect(await run(["148043"], { view: build(148043, "canceled", [started("a"), neverStarted("b")]) })).toEqual({
      stdout: { build: "148043", count: 1, top: top("a") },
      stderr: ["build #148043: 1 test-bun jobs across 1 platforms (1 never started)"],
      exitCode: 0,
      calls: ["bk build view 148043"],
      // Not "b": the log of a job that never started is empty.
      requested: ["a"],
    });
  });

  const noTestFile = (state: string) => [
    "build #148043: 1 test-bun jobs across 1 platforms",
    `error: build #148043 (state=${state}) has no test timings: no test file in the logs of its 1 started test-bun jobs`,
    "note: a `failed <job id>` line above names a log that could not be downloaded. The other logs are in <tmp>/bun-ci-logs-148043",
  ];

  test.concurrent("a build whose started jobs ran no test file: exit 1, nothing on stdout", async () => {
    expect(await run(["148043"], { view: build(148043, "canceled", [started("a")]), inSetup: ["a"] })).toEqual({
      stdout: "",
      stderr: noTestFile("canceled"),
      exitCode: 1,
      calls: ["bk build view 148043"],
      requested: ["a"],
    });
  });

  test.concurrent("the log of a job that still runs is not kept: the next run downloads it again", async () => {
    using cache = tempDir("ci-slowest-cache", {});
    const tmp = String(cache);
    const running = build(148043, "running", [started("a", { state: "running", finished_at: null })]);
    const finished = build(148043, "passed", [started("a")]);
    const report = {
      stdout: { build: "148043", count: 1, top: top("a") },
      stderr: ["build #148043: 1 test-bun jobs across 1 platforms"],
      exitCode: 0,
      calls: ["bk build view 148043"],
    };
    expect({
      whileInSetup: await run(["148043"], { view: running, inSetup: ["a"], tmp }),
      finished: await run(["148043"], { view: finished, tmp }),
      // The log of a finished job is kept.
      again: await run(["148043"], { view: finished, tmp }),
    }).toEqual({
      whileInSetup: {
        stdout: "",
        stderr: noTestFile("running"),
        exitCode: 1,
        calls: ["bk build view 148043"],
        requested: ["a"],
      },
      finished: { ...report, requested: ["a"] },
      again: { ...report, requested: [] },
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
