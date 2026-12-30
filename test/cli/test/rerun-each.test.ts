import { expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug, tempDir, withoutAsanQuarantine } from "harness";

test("--rerun-each should run tests exactly N times", async () => {
  using dir = tempDir("test-rerun-each", {
    "counter.test.ts": `
      import { test, expect } from "bun:test";

      // Use a global counter that persists across module reloads
      if (!globalThis.testRunCounter) {
        globalThis.testRunCounter = 0;
      }

      test("should increment counter", () => {
        globalThis.testRunCounter++;
        console.log(\`Run #\${globalThis.testRunCounter}\`);
        expect(true).toBe(true);
      });
    `,
  });

  // Test with --rerun-each=3
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "counter.test.ts", "--rerun-each=3"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(exitCode).toBe(0);

  // Should see "Run #1", "Run #2", "Run #3" in the output
  expect(stdout).toContain("Run #1");
  expect(stdout).toContain("Run #2");
  expect(stdout).toContain("Run #3");

  // Should NOT see "Run #4"
  expect(stdout).not.toContain("Run #4");

  // Should run exactly 3 tests - check stderr for test summary
  const combined = stdout + stderr;
  expect(combined).toMatch(/3 pass/);

  // Test with --rerun-each=1 (should run once)
  await using proc2 = Bun.spawn({
    cmd: [bunExe(), "test", "counter.test.ts", "--rerun-each=1"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout2, stderr2, exitCode2] = await Promise.all([proc2.stdout.text(), proc2.stderr.text(), proc2.exited]);

  expect(exitCode2).toBe(0);
  const combined2 = stdout2 + stderr2;
  expect(combined2).toMatch(/1 pass/);
});

test.concurrent("--rerun-each runs afterEach registered by an imported module", async () => {
  using dir = tempDir("test-rerun-each-imported-after-each", {
    "cleanup.ts": `
      import { afterEach } from "bun:test";

      let count = 0;
      export const increment = () => ++count;
      afterEach(() => {
        count = 0;
        console.log("cleanup");
      });
    `,
    "counter.test.ts": `
      import { expect, test } from "bun:test";
      import { increment } from "./cleanup";

      test("starts with clean state", () => {
        expect(increment()).toBe(1);
      });
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "counter.test.ts", "--rerun-each=3"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ cleanup: stdout.match(/^cleanup$/gm), summary: stderr.match(/\d+ pass/)?.[0], exitCode }).toEqual({
    cleanup: ["cleanup", "cleanup", "cleanup"],
    summary: "3 pass",
    exitCode: 0,
  });
});

test.concurrent("--rerun-each reloads the queried module that registers afterEach", async () => {
  using dir = tempDir("test-rerun-each-queried-after-each", {
    "cleanup.ts": `
      import { afterEach } from "bun:test";
      const keyed = import.meta.url.includes("?tag=one");
      console.log("evaluated", keyed ? "keyed" : "plain");
      if (keyed) afterEach(() => console.log("keyed cleanup"));
      export const value = {};
    `,
    "counter.test.ts": `
      import { expect, test } from "bun:test";
      import { value as plain } from "./cleanup.ts";
      import { value as keyed } from "./cleanup.ts?tag=one";
      const state = globalThis as typeof globalThis & { plain?: object };

      test("plain cache identity stays stable", () => {
        expect(plain).not.toBe(keyed);
        state.plain ??= plain;
        expect(plain).toBe(state.plain);
      });
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "counter.test.ts", "--rerun-each=3"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.match(/^(evaluated plain|keyed cleanup)$/gm)).toEqual([
    "evaluated plain",
    "keyed cleanup",
    "keyed cleanup",
    "keyed cleanup",
  ]);
  expect(stderr).toMatch(/3 pass/);
  expect(exitCode).toBe(0);
});

test.concurrent("--rerun-each reloads the queried CommonJS module that registers afterEach", async () => {
  using dir = tempDir("test-rerun-each-queried-commonjs-after-each", {
    "cleanup.cjs": `
      const { afterEach } = require("bun:test");
      let count = 0;
      exports.increment = () => ++count;
      if (__filename.endsWith("?tag=one")) {
        afterEach(() => {
          count = 0;
          console.log("queried cleanup");
        });
      } else {
        console.log("plain initialized");
      }
    `,
    "outer.cjs": `
      exports.increment = require("./cleanup.cjs?tag=one").increment;
    `,
    "counter.test.ts": `
      import { expect, test } from "bun:test";
      const plain = require("./cleanup.cjs");
      const outer = require("./outer.cjs");
      globalThis.plain ??= plain;

      test("cleans the queried module without reloading its plain sibling", () => {
        expect(plain).toBe(globalThis.plain);
        expect(outer.increment()).toBe(1);
      });
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "counter.test.ts", "--rerun-each=3"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.match(/^(plain initialized|queried cleanup)$/gm)).toEqual([
    "plain initialized",
    "queried cleanup",
    "queried cleanup",
    "queried cleanup",
  ]);
  expect(stderr).toMatch(/3 pass/);
  expect(exitCode).toBe(0);
});

test("--rerun-each should report correct file count", async () => {
  using dir = tempDir("test-rerun-each-file-count", {
    "test1.test.ts": `
      import { test, expect } from "bun:test";
      test("test in file 1", () => {
        expect(true).toBe(true);
      });
    `,
  });

  // Run with --rerun-each=3
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "test1.test.ts", "--rerun-each=3"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(exitCode).toBe(0);

  // Should report "Ran 3 tests across 1 file" not "across 3 files"
  const combined = stdout + stderr;
  expect(combined).toContain("Ran 3 tests across 1 file");
  expect(combined).not.toContain("across 3 files");
});

test("--rerun-each should handle test failures correctly", async () => {
  using dir = tempDir("test-rerun-each-fail", {
    "fail.test.ts": `
      import { test, expect } from "bun:test";

      if (!globalThis.failCounter) {
        globalThis.failCounter = 0;
      }

      test("fails on second run", () => {
        globalThis.failCounter++;
        console.log(\`Attempt #\${globalThis.failCounter}\`);
        // Fail on the second run
        expect(globalThis.failCounter).not.toBe(2);
      });
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "fail.test.ts", "--rerun-each=3"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  // Should have non-zero exit code due to failure
  expect(exitCode).not.toBe(0);

  // Should see all three attempts
  expect(stdout).toContain("Attempt #1");
  expect(stdout).toContain("Attempt #2");
  expect(stdout).toContain("Attempt #3");

  // Should report 2 passes and 1 failure - check both stdout and stderr
  const combined = stdout + stderr;
  expect(combined).toMatch(/2 pass/);
  expect(combined).toMatch(/1 fail/);
});

// https://github.com/oven-sh/bun/issues/23705
test("--rerun-each resets the toMatchSnapshot() counter between reruns", async () => {
  using dir = tempDir("test-rerun-each-snapshot", {
    "snap.test.ts": `
      import { test, expect } from "bun:test";
      test("snap", () => {
        expect("hello").toMatchSnapshot();
      });
    `,
    "__snapshots__/snap.test.ts.snap":
      "// Bun Snapshot v1, https://bun.sh/docs/test/snapshots\n" + '\nexports[`snap 1`] = `"hello"`;\n',
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "snap.test.ts", "--rerun-each=3"],
    env: { ...bunEnv, CI: "true" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const combined = stdout + stderr;

  expect(combined).not.toContain("Snapshot creation is disabled");
  expect(combined).toMatch(/3 pass/);
  expect(combined).toMatch(/0 fail/);
  expect(exitCode).toBe(0);
});

// https://github.com/oven-sh/bun/issues/23705 — same counter bug via { retry } / { repeats }
test("toMatchSnapshot() counter is reset between per-test retry / repeats", async () => {
  using dir = tempDir("test-retry-snapshot", {
    "snap.test.ts": `
      import { test, expect } from "bun:test";
      let n = 0;
      test("retried", () => {
        expect("a").toMatchSnapshot();
        if (++n < 3) throw new Error("retry me");
      }, { retry: 3 });
      test("repeated", () => {
        expect("b").toMatchSnapshot();
      }, { repeats: 2 });
      test("after", () => {
        expect("c").toMatchSnapshot();
        expect("d").toMatchSnapshot();
      });
    `,
    "__snapshots__/snap.test.ts.snap":
      "// Bun Snapshot v1, https://bun.sh/docs/test/snapshots\n" +
      '\nexports[`retried 1`] = `"a"`;\n' +
      '\nexports[`repeated 1`] = `"b"`;\n' +
      '\nexports[`after 1`] = `"c"`;\n' +
      '\nexports[`after 2`] = `"d"`;\n',
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "snap.test.ts"],
    env: { ...bunEnv, CI: "true" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const combined = stdout + stderr;

  expect(combined).not.toContain("Snapshot creation is disabled");
  expect(combined).toMatch(/3 pass/);
  expect(combined).toMatch(/0 fail/);
  expect(exitCode).toBe(0);
});

test("a retry rolls back only its own attempt's toMatchSnapshot() counters", async () => {
  using dir = tempDir("test-retry-snapshot-own", {
    "snap.test.ts": `
      import { test, expect } from "bun:test";
      import { test as vitestTest } from "vitest";
      test("same name", () => {
        expect("first 1").toMatchSnapshot();
        expect("first 2").toMatchSnapshot();
      });
      let attempts = 0;
      test("same name", () => {
        expect("second 1").toMatchSnapshot();
        expect("hinted").toMatchSnapshot("hint");
        if (++attempts < 3) throw new Error("retry me");
        expect("second 2").toMatchSnapshot();
      }, { retry: 3 });

      const retried = Promise.withResolvers();
      let isRetry = false;
      vitestTest.concurrent("retries", { retry: 1 }, async ({ expect }) => {
        expect("retries 1").toMatchSnapshot();
        if (isRetry) return retried.resolve();
        isRetry = true;
        throw new Error("retry me");
      });
      vitestTest.concurrent("beside it", async ({ expect }) => {
        expect("beside 1").toMatchSnapshot();
        await retried.promise;
        expect("beside 2").toMatchSnapshot();
      });
    `,
    "__snapshots__/snap.test.ts.snap":
      "// Bun Snapshot v1, https://bun.sh/docs/test/snapshots\n" +
      '\nexports[`same name 1`] = `"first 1"`;\n' +
      '\nexports[`same name 2`] = `"first 2"`;\n' +
      '\nexports[`same name 3`] = `"second 1"`;\n' +
      '\nexports[`same name: hint 1`] = `"hinted"`;\n' +
      '\nexports[`same name 4`] = `"second 2"`;\n' +
      '\nexports[`retries 1`] = `"retries 1"`;\n' +
      '\nexports[`beside it 1`] = `"beside 1"`;\n' +
      '\nexports[`beside it 2`] = `"beside 2"`;\n',
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "snap.test.ts"],
    env: { ...bunEnv, CI: "true" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const results = (stdout + stderr).match(/^\((pass|fail)\) [\w ]+/gm)?.map(line => line.trimEnd());
  expect(results?.toSorted()).toEqual(["(pass) beside it", "(pass) retries", "(pass) same name", "(pass) same name"]);
  expect(exitCode).toBe(0);
});

test("--rerun-each re-evaluates a file whose path is not ASCII", async () => {
  using dir = tempDir("test-rerun-each-dír-ñ", {
    "counter.test.ts": `
      import { test, expect } from "bun:test";
      globalThis.testRunCounter = (globalThis.testRunCounter ?? 0) + 1;
      test("evaluated", () => {
        console.log(\`Run #\${globalThis.testRunCounter}\`);
        expect(true).toBe(true);
      });
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "counter.test.ts", "--rerun-each=3"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout.match(/Run #\d/g)).toEqual(["Run #1", "Run #2", "Run #3"]);
  expect(stdout + stderr).toMatch(/3 pass/);
  expect(exitCode).toBe(0);
});

// Without ASAN's quarantine the second run gets the memory that the first one freed, as in a release build.
test.concurrent.each([
  [
    "done(error)",
    `import { test } from "bun:test";
     test.concurrent("late", done => {
       if (!globalThis.done) return void (globalThis.done = done);
       globalThis.done(new Error("from the first run"));
       done();
     }, globalThis.done ? 0 : 1);
     test.concurrent("beside it", () => {});`,
    ["(fail) late", "error: from the first run", "(pass) late"],
  ],
  [
    "t.skip()",
    `import { setDefaultTimeout } from "bun:test";
     import { test } from "node:test";
     setDefaultTimeout(globalThis.resume ? 0 : 1);
     test("late", async t => {
       if (!globalThis.resume) {
         await new Promise(resolve => (globalThis.resume = resolve));
         return t.skip();
       }
       globalThis.resume();
       await new Promise(resolve => setImmediate(resolve));
     });`,
    ["(fail) late", "(pass) late"],
  ],
])("a late %s of a test that timed out does not decide the next run's result", async (_, source, expected) => {
  using dir = tempDir("test-rerun-each-late", { "late.test.js": source });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "late.test.js", "--rerun-each=2"],
    env: withoutAsanQuarantine(bunEnv),
    cwd: String(dir),
    stderr: "pipe",
    stdout: "ignore",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

  expect(stderr.match(/^(\(\w+\) late|error: .*)/gm)).toEqual(expected);
  expect(exitCode).toBe(1);
});

test.skipIf(!isDebug)("the debug log describes an expect() of a describe() whose run is over", async () => {
  using dir = tempDir("test-rerun-each-debug-log", {
    "kept.test.js": `
      import { describe, expect, test } from "bun:test";
      describe("outer", () => {
        const isFirstRun = !globalThis.kept;
        globalThis.kept = Array.from({ length: 10 }, () => expect(1));
        test("collects", () => {
          if (!isFirstRun) Bun.gc(true);
        });
      });
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "kept.test.js", "--rerun-each=2"],
    env: { ...bunEnv, BUN_DEBUG_bun_test_group: "1" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "ignore",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

  expect(stderr.match(/^\(\w+\) outer > collects/gm)).toEqual(["(pass) outer > collects", "(pass) outer > collects"]);
  expect(exitCode).toBe(0);
});
