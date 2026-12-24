import { describe, expect, test } from "bun:test";
import { readFileSync, symlinkSync, writeFileSync } from "fs";
import {
  bunEnv,
  bunExe,
  isASAN,
  isDebug,
  isLinux,
  isWindows,
  libcPathForDlopen,
  normalizeBunSnapshot,
  reservePids,
  tempDir,
  tls,
  untilEveryThreadIs,
} from "harness";
import { mkfifo } from "mkfifo";
import path from "path";

test("--parallel: each worker has a unique JEST_WORKER_ID and BUN_TEST_WORKER_ID", async () => {
  // No file ends before all have begun; otherwise one fast worker handles all three.
  const fixture = `
    import { test } from "bun:test";
    import { readdirSync, writeFileSync } from "fs";
    const count = ending => readdirSync(".").filter(name => name.endsWith(ending)).length;
    test("t", async () => {
      writeFileSync(import.meta.file + ".begun", "");
      while (count(".begun") < count(".test.js")) await Bun.sleep(1);
      console.log("WID=" + process.env.JEST_WORKER_ID + " " + process.env.BUN_TEST_WORKER_ID);
    }, 30_000);
  `;
  using dir = tempDir("parallel-worker-id", {
    "a.test.js": fixture,
    "b.test.js": fixture,
    "c.test.js": fixture,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=3"],
    env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const out = stdout + stderr;
  expect(out).not.toContain("WID=undefined");
  // 1-indexed; JEST_WORKER_ID and BUN_TEST_WORKER_ID always match.
  const seen = [...out.matchAll(/WID=(\d+) (\d+)/g)].map(m => {
    expect(m[1]).toBe(m[2]);
    return m[1];
  });
  expect(seen.sort()).toEqual(["1", "2", "3"]);
  expect(exitCode).toBe(0);

  // K<=1 serial-fallback (single file, or --parallel=1) still sets WORKER_ID=1
  // so tests can rely on it whenever --parallel is passed (matches Jest).
  using single = tempDir("parallel-worker-id-single", { "a.test.js": fixture });
  await using p2 = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=5"],
    env: bunEnv,
    cwd: String(single),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [o2, e2, c2] = await Promise.all([p2.stdout.text(), p2.stderr.text(), p2.exited]);
  expect(o2 + e2).toContain("WID=1 1");
  expect(o2 + e2).not.toContain("WID=undefined");
  expect(c2).toBe(0);
});

test("--parallel: the link to the coordinator does not make a delay of 0 wait for Node's minimum of 1 ms", async () => {
  const fixture = `
    import { test } from "bun:test";
    test("t", async () => {
      let fastest = Infinity;
      for (let i = 0; i < 100; i++) {
        const start = performance.now();
        await new Promise(resolve => setTimeout(resolve, 0));
        fastest = Math.min(fastest, performance.now() - start);
      }
      console.log(JSON.stringify({ isWorker: "BUN_TEST_WORKER_ID" in process.env, waits: fastest >= 1 }));
    });
  `;
  using dir = tempDir("parallel-delay-of-0", { "a.test.js": fixture, "b.test.js": fixture });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2"],
    env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0", BUN_TEST_WORKER_ID: undefined },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(Array.from((stdout + stderr).matchAll(/^\{.*\}/gm), match => JSON.parse(match[0]))).toEqual([
    { isWorker: true, waits: false },
    { isWorker: true, waits: false },
  ]);
  expect(exitCode).toBe(0);
});

test.each([
  ["--parallel=2", ["a.test.js", "b.test.js", "c.test.js"], /^(1,1,1,1|2,2,2,2)$/],
  // These two fall back to a serial run.
  ["--parallel=1", ["a.test.js", "b.test.js"], /^1,1,1,1$/],
  ["--parallel=4", ["a.test.js"], /^1,1,1,1$/],
])("%s: VITEST_POOL_ID and VITEST_WORKER_ID are the worker's index too", async (flag, files, ids) => {
  const fixture = `console.log("IDS=" + [process.env.JEST_WORKER_ID, process.env.VITEST_POOL_ID, process.env.VITEST_WORKER_ID, import.meta.env.VITEST_POOL_ID]);`;
  using dir = tempDir("parallel-vitest-ids", Object.fromEntries(files.map(file => [file, fixture])));
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", flag],
    // Inherited values must be overwritten.
    env: { ...bunEnv, VITEST_POOL_ID: "inherited", VITEST_WORKER_ID: "inherited" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const seen = [...(stdout + stderr).matchAll(/IDS=(.*)/g)].map(match => match[1]);
  expect(seen).toEqual(files.map(() => expect.stringMatching(ids)));
  expect(exitCode).toBe(0);
});

test.each([[[]], [["--isolate"]]])(
  "without --parallel VITEST_POOL_ID and VITEST_WORKER_ID are 1 and JEST_WORKER_ID is not set: %j",
  async flags => {
    const fixture = `console.log("IDS=" + JSON.stringify([process.env.JEST_WORKER_ID, process.env.BUN_TEST_WORKER_ID, process.env.VITEST_POOL_ID, process.env.VITEST_WORKER_ID, import.meta.env.VITEST_POOL_ID]));`;
    using dir = tempDir("serial-vitest-ids", { "a.test.js": fixture, "b.test.js": fixture });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", ...flags],
      env: {
        ...bunEnv,
        JEST_WORKER_ID: undefined,
        BUN_TEST_WORKER_ID: undefined,
        VITEST_POOL_ID: "inherited",
        VITEST_WORKER_ID: "inherited",
      },
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const seen = [...(stdout + stderr).matchAll(/IDS=(.*)/g)].map(match => JSON.parse(match[1]));
    expect(seen).toEqual([
      [null, null, "1", "1", "1"],
      [null, null, "1", "1", "1"],
    ]);
    expect(exitCode).toBe(0);
  },
);

test("--parallel runs files across workers and aggregates totals", async () => {
  using dir = tempDir("parallel-basic", {
    "a.test.js": `import {test,expect} from "bun:test"; test("a1",()=>expect(1).toBe(1)); test("a2",()=>expect(1).toBe(1));`,
    "b.test.js": `import {test,expect} from "bun:test"; test("b1",()=>expect(1).toBe(1));`,
    "c.test.js": `import {test,expect} from "bun:test"; test("c1",()=>expect(1).toBe(1)); test("c2",()=>expect(1).toBe(1)); test("c3",()=>expect(1).toBe(1));`,
    "d.test.js": `import {test,expect} from "bun:test"; test("d1",()=>expect(1).toBe(1));`,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout).toContain("PARALLEL");
  // workers are an implementation detail; output never mentions them
  expect(stderr).not.toContain("worker");
  // every file reported once
  for (const f of ["a.test.js", "b.test.js", "c.test.js", "d.test.js"]) {
    expect(stderr).toContain(f);
  }
  // summary totals are correct regardless of execution order
  expect(stderr).toContain("7 pass");
  expect(stderr).toContain("0 fail");
  expect(stderr).toContain("Ran 7 tests across 4 files.");
  expect(normalizeBunSnapshot(stdout, dir)).toMatchInlineSnapshot(`"bun test <version> (<revision>) 2x PARALLEL"`);
  expect(exitCode).toBe(0);
});

test("--parallel surfaces failures and exits non-zero", async () => {
  using dir = tempDir("parallel-fail", {
    "ok.test.js": `import {test,expect} from "bun:test"; test("ok",()=>expect(1).toBe(1));`,
    "bad.test.js": `import {test,expect} from "bun:test"; test("bad",()=>expect(1).toBe(2));`,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout).toContain("PARALLEL");
  expect(stderr).toContain("bad.test.js");
  expect(stderr).toContain("1 pass");
  expect(stderr).toContain("1 fail");
  expect(exitCode).toBe(1);
});

test("--parallel marks a file whose worker exits mid-run as failed (no retry)", async () => {
  using dir = tempDir("parallel-crash", {
    "a.test.js": `import {test,expect} from "bun:test"; test("a",()=>expect(1).toBe(1));`,
    "b.test.js": `import {test,expect} from "bun:test"; test("b",()=>expect(1).toBe(1));`,
    "boom.test.js": `import {test} from "bun:test"; test("boom",()=>process.exit(7));`,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  // good files still ran and passed in a fresh worker
  expect(stderr).toContain("a.test.js");
  expect(stderr).toContain("b.test.js");
  // crashed file is counted as a failure once — never retried, so an
  // intermittent worker crash can't be masked by a passing second attempt.
  expect(stderr).not.toContain("retrying");
  expect(stderr).toContain("boom.test.js");
  expect(stderr).toContain("(worker crashed: exit code 7)");
  // summary counts the crash as one failure
  expect(stderr).toContain("Ran 3 tests across 3 files.");
  expect(exitCode).toBe(1);
});

// The label must use the OS's name for the number the worker died from. Signal
// 16 on Linux is SIGSTKFLT (it used to be labeled "SIG16"). SIGUSR2 is 31 on
// macOS, where 31 used to be read with Linux numbering as SIGSYS, a crash
// signal that aborted the whole run. Neither signal is a crash.
const deathSignal = isLinux ? "SIGSTKFLT" : "SIGUSR2";
test.skipIf(isWindows)(`--parallel labels a worker killed by ${deathSignal} with that name`, async () => {
  using dir = tempDir("parallel-signal-name", {
    "a.test.js": `import {test,expect} from "bun:test"; test("a",()=>expect(1).toBe(1));`,
    "die.test.js": `
      import {test} from "bun:test";
      import {constants} from "os";
      test("die", () => process.kill(process.pid, constants.signals.${deathSignal}));
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toContain(`(worker crashed: ${deathSignal})`);
  expect(stderr).toContain("Ran 2 tests across 2 files.");
  expect(exitCode).toBe(1);
});

// Concurrency is proven deterministically by the lazy-spawn PID-count tests
// below; the timing-based "faster than serial" assertion was load-sensitive
// and removed.

test("--parallel without N is accepted and runs all files", async () => {
  using dir = tempDir("parallel-default", {
    "a.test.js": `import {test,expect} from "bun:test"; test("a",()=>expect(1).toBe(1));`,
    "b.test.js": `import {test,expect} from "bun:test"; test("b",()=>expect(1).toBe(1));`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toContain("PARALLEL");
  expect(stderr).toContain("Ran 2 tests across 2 files.");
  expect(exitCode).toBe(0);
});

test("--parallel forwards -t to workers", async () => {
  using dir = tempDir("parallel-filter", {
    "a.test.js": `import {test,expect} from "bun:test"; test("keep_a",()=>expect(1).toBe(1)); test("drop_a",()=>expect(1).toBe(2));`,
    "b.test.js": `import {test,expect} from "bun:test"; test("drop_b",()=>expect(1).toBe(2));`,
    "c.test.js": `import {test,expect} from "bun:test"; test("keep_c",()=>expect(1).toBe(1));`,
    "d.test.js": `import {test,expect} from "bun:test"; test("drop_d",()=>expect(1).toBe(2));`,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", "-t", "keep"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout).toContain("PARALLEL");
  // Only keep_a and keep_c run; drop_* tests would fail if executed.
  expect(stderr).toContain("2 pass");
  expect(stderr).toContain("0 fail");
  expect(exitCode).toBe(0);
});

test("--parallel: the workers read the file that --config names, and not ./bunfig.toml", async () => {
  const file = `
    import { expect, test, vi } from "vitest";
    const fn = vi.fn();
    test("first", () => void fn());
    test("second", () => { console.log(JSON.stringify([fn.mock.calls.length, globalThis.preloads])); });
  `;
  using dir = tempDir("parallel-config", {
    "a.test.js": file,
    "b.test.js": file,
    "bunfig.toml": `[test]\npreload = ["./not-named.js"]`,
    "other/named.toml": `[test]\nclearMocks = false\npreload = ["./named.js"]`,
    "not-named.js": `(globalThis.preloads ??= []).push("not named");`,
    "named.js": `(globalThis.preloads ??= []).push("named");`,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "--config=other/named.toml", "test", "--parallel=2"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  // What a worker prints comes out with the report.
  expect((stdout + stderr).split("\n").filter(line => line.startsWith("["))).toEqual(Array(2).fill(`[1,["named"]]`));
  expect(stderr).toContain("4 pass");
  expect(exitCode).toBe(0);
});

test("--parallel --bail stops dispatching new files after threshold", async () => {
  // Every file fails, so whichever two the Scanner hands out first will
  // trigger bail before any third file is dispatched. Order-independent.
  const files: Record<string, string> = {};
  for (const f of ["a", "b", "c", "d", "e", "f"]) {
    files[`${f}.test.js`] = `import {test,expect} from "bun:test"; test("${f}",()=>expect(1).toBe(2));`;
  }
  using dir = tempDir("parallel-bail", files);

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", "--bail=1"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout).toContain("PARALLEL");
  expect(stderr).toContain("Bailed out after 1 failure");
  // At most the two initially-dispatched files ran; the other four never did.
  const m = stderr.match(/across (\d+) files?\./);
  expect(m).not.toBeNull();
  expect(Number(m![1])).toBeLessThanOrEqual(2);
  expect(exitCode).toBe(1);
});

test(
  "--parallel --bail: a worker that dies mid-file after the bail is reported as a crash",
  async () => {
    // Two files run side by side. `a` fails (tripping --bail=1) only once `b`
    // is running; `b` then waits for a's worker to be gone (it is shut down
    // right after the bail) before exiting mid-file. The coordinator has to
    // report that exit as a crash of b: only a worker panic makes sibling
    // deaths collateral, a plain bail does not.
    const poll = `
    const deadline = Date.now() + 30_000;
    function waitFor(cond) { while (!cond() && Date.now() < deadline) Bun.sleepSync(5); }
  `;
    using dir = tempDir("parallel-bail-then-exit", {
      "a.test.js": `
      import { test, expect } from "bun:test";
      import { existsSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      ${poll}
      test("fail once b is running", () => {
        waitFor(() => existsSync(join(import.meta.dir, "b-started")));
        writeFileSync(join(import.meta.dir, "a-pid"), String(process.pid));
        expect(1).toBe(2);
      }, 60_000);
    `,
      "b.test.js": `
      import { test } from "bun:test";
      import { existsSync, readFileSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      ${poll}
      test("exit after a's worker is gone", () => {
        writeFileSync(join(import.meta.dir, "b-started"), "");
        const pidFile = join(import.meta.dir, "a-pid");
        let pid = 0;
        waitFor(() => existsSync(pidFile) && (pid = Number(readFileSync(pidFile, "utf8"))) > 0);
        waitFor(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
        process.exit(7);
      }, 60_000);
    `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--parallel=2", "--bail=1"],
      env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0" },
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toContain("Bailed out after 1 failure");
    expect(stderr).toContain("b.test.js");
    expect(stderr).toContain("(worker crashed: exit code 7)");
    expect(stderr).not.toContain("sibling worker panicked");
    expect(exitCode).toBe(1);
  },
  isASAN || isDebug ? 60_000 : 20_000,
);

// POSIX classifies worker crashes as panics by fatal signal — see
// is_panic_status. (On Windows a crash caught by Bun's crash handler exits
// with code 3, indistinguishable from process.exit(3); the Windows
// classification below works on raw NTSTATUS exit codes instead.)
test.skipIf(isWindows)(
  "--parallel --bail: a worker panic still prints the panic banner and stops sibling workers",
  async () => {
    using dir = tempDir("parallel-bail-panic", {
      "a-hang.test.js": `import {test} from "bun:test"; test("hang", async () => { await new Promise(() => {}); }, 999999);`,
      // A real segfault the OS delivers on every platform (SIGSEGV isn't a
      // signal you can `process.kill` on Windows).
      "b-panic.test.js": `import {test} from "bun:test"; import { crash_handler } from "bun:internal-for-testing"; test("panic", () => { crash_handler.segfault(); });`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--parallel=2", "--bail=1"],
      // CI sets BUN_CRASH_REPORT_URL; a deliberate segfault must not upload
      // there or the runner pins it on the next unrelated failing test.
      env: {
        ...bunEnv,
        BUN_TEST_PARALLEL_SCALE_MS: "0",
        BUN_CRASH_REPORT_URL: "",
        BUN_ENABLE_CRASH_REPORTING: "0",
      },
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("a test worker process crashed with");
    expect(stderr).toContain("Aborting");
    expect(exitCode).not.toBe(0);
  },
  isASAN || isDebug ? 60_000 : 20_000,
);

// Windows delivers no signals: a native fault that bypasses Bun's crash
// handler (__fastfail — Rust aborts, /GS checks) terminates the worker with
// the raw NTSTATUS as its exit code, and so does abort(), reported or not. The
// coordinator must recognize that as a crash and abort the run like the
// fatal-signal path above, not narrow 0xC0000409 to "exit code 9" and carry
// on as if the test had called process.exit(9).
test.skipIf(!isWindows).each(["fastfail", "abort"])(
  "--parallel: a worker dying with a fatal NTSTATUS prints the crash banner and aborts (%s)",
  async approach => {
    using dir = tempDir("parallel-ntstatus", {
      // Hangs forever so its worker is still mid-file when the sibling
      // crashes: the abort must terminate it (TerminateProcess) rather than
      // wait for it, or the run would stall past the banner.
      "a-hang.test.js": `import {test} from "bun:test"; test("hang", async () => { await new Promise(() => {}); }, 999999);`,
      "b-crash.test.js": `import {test} from "bun:test"; import { crash_handler } from "bun:internal-for-testing"; test("crash", () => { crash_handler.${approach}(); });`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--parallel=2"],
      // A deliberate crash must not upload a report (see the POSIX test above).
      env: {
        ...bunEnv,
        BUN_TEST_PARALLEL_SCALE_MS: "0",
        BUN_CRASH_REPORT_URL: "",
        BUN_ENABLE_CRASH_REPORTING: "0",
      },
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // 0xC0000409 = STATUS_STACK_BUFFER_OVERRUN, reported untruncated and in hex
    expect(stderr).toContain("(worker crashed: exit code 0xC0000409)");
    expect(stderr).toContain("a test worker process crashed with exit code 0xC0000409");
    expect(stderr).toContain("Aborting");
    // the hung sibling was torn down and accounted, not waited on
    expect(stderr).toContain("aborted: sibling worker panicked");
    expect(exitCode).not.toBe(0);
  },
  isASAN || isDebug ? 60_000 : 20_000,
);

// POSIX twin of the NTSTATUS test: fastfail resets the SIGABRT disposition
// and raises it, so the worker dies by the raw signal with no crash-handler
// banner, and the fatal-signal classification aborts the run.
test.skipIf(isWindows)(
  "--parallel: a worker dying of a raw SIGABRT (fastfail) aborts the run",
  async () => {
    using dir = tempDir("parallel-fastfail-posix", {
      "a-hang.test.js": `import {test} from "bun:test"; test("hang", async () => { await new Promise(() => {}); }, 999999);`,
      "b-fastfail.test.js": `import {test} from "bun:test"; import { crash_handler } from "bun:internal-for-testing"; test("fastfail", () => { crash_handler.fastfail(); });`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--parallel=2"],
      // A deliberate crash must not upload a report (see the POSIX test above).
      env: {
        ...bunEnv,
        BUN_TEST_PARALLEL_SCALE_MS: "0",
        BUN_CRASH_REPORT_URL: "",
        BUN_ENABLE_CRASH_REPORTING: "0",
      },
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("(worker crashed: SIGABRT)");
    expect(stderr).toContain("a test worker process crashed with SIGABRT");
    expect(stderr).toContain("Aborting");
    expect(stderr).toContain("aborted: sibling worker panicked");
    expect(exitCode).not.toBe(0);
  },
  isASAN || isDebug ? 60_000 : 20_000,
);

test.skipIf(isWindows)(
  "--parallel: the JUnit report has a failure for every file that an abort cut short or left out",
  async () => {
    const passes = `import {test} from "bun:test"; test("passes", () => {});`;
    using dir = tempDir("parallel-abort-junit", {
      "a-cut-short.test.js": `import {test} from "bun:test"; import {writeFileSync} from "node:fs";
        test("finished", () => {});
        test("hang", async () => { writeFileSync("one-finished", ""); await new Promise(() => {}); }, 999999);`,
      // The first worker never gets past the file above, so some of these are never started.
      "b1.test.js": passes,
      "b2.test.js": passes,
      "b3.test.js": passes,
      "b4.test.js": passes,
      "z-fastfail.test.js": `import {test} from "bun:test"; import {existsSync} from "node:fs"; import { crash_handler } from "bun:internal-for-testing";
        test("fastfail", async () => { while (!existsSync("one-finished")) await Bun.sleep(1); crash_handler.fastfail(); }, 999999);`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--parallel=2", "--reporter=junit", "--reporter-outfile=junit.xml"],
      env: {
        ...bunEnv,
        BUN_TEST_PARALLEL_SCALE_MS: "0",
        BUN_CRASH_REPORT_URL: "",
        BUN_ENABLE_CRASH_REPORTING: "0",
      },
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const aborted = [...stderr.matchAll(/ (\S+\.test\.js) \((aborted: [^)]+)\)/g)].map(([, file, reason]) => [
      file,
      reason,
    ]);
    expect(aborted).toContainEqual(["a-cut-short.test.js", "aborted: sibling worker panicked"]);
    expect(aborted.map(([, reason]) => reason)).toContain("aborted: worker panicked");

    const xml = await Bun.file(path.join(String(dir), "junit.xml")).text();
    const suites = Object.fromEntries(
      xml.split("<testsuite ").map(suite => [suite.match(/^name="([^"]+)"/)?.[1], suite]),
    );
    for (const [file, reason] of aborted) {
      expect(suites[file]).toContain(`<testcase name="(aborted)"`);
      expect(suites[file]).toContain(`message="${reason}"`);
    }
    expect(suites["a-cut-short.test.js"]).toContain(`<testcase name="finished"`);
    expect(suites["a-cut-short.test.js"]).toMatch(/^name="a-cut-short.test.js" [^>]*tests="2" [^>]*failures="1"/);
    expect(exitCode).not.toBe(0);
  },
  isASAN || isDebug ? 60_000 : 20_000,
);

test("--parallel prints per-test lines under their file's header", async () => {
  using dir = tempDir("parallel-output", {
    "a.test.js": `import {test,expect} from "bun:test";
      test("alpha-one",()=>expect(1).toBe(1));
      test("alpha-two",()=>expect(1).toBe(1));`,
    "b.test.js": `import {test,expect} from "bun:test";
      test("bravo-one",()=>expect(1).toBe(1));
      test("bravo-two",()=>expect(1).toBe(1));`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout).toContain("PARALLEL");
  // Per-test lines appear (matching serial output's "(pass) name" format).
  expect(stderr).toMatch(/\(pass\) alpha-one/);
  expect(stderr).toMatch(/\(pass\) alpha-two/);
  expect(stderr).toMatch(/\(pass\) bravo-one/);
  expect(stderr).toMatch(/\(pass\) bravo-two/);
  // Result lines from concurrent workers may interleave; whenever the source
  // file changes the header is re-emitted, so the nearest preceding header
  // for any alpha-* line is always a.test.js (and likewise for bravo-*).
  const lines = stderr.split("\n");
  let header = "";
  for (const ln of lines) {
    if (ln.endsWith(".test.js:")) header = ln;
    else if (ln.includes("alpha-")) expect(header).toBe("a.test.js:");
    else if (ln.includes("bravo-")) expect(header).toBe("b.test.js:");
  }
  expect(exitCode).toBe(0);
});

test("--parallel streams test results in realtime, not buffered per-file", async () => {
  // Each file: one fast test then one slow test. With 2 workers running
  // concurrently the first two results should arrive long before both files
  // would finish (which is gated on the 600ms slow test). Per-file buffering
  // would withhold output until ~600ms; per-test streaming surfaces the fast
  // results within the worker spawn + first-tick latency.
  using dir = tempDir("parallel-realtime", {
    "a.test.js": `import {test,expect} from "bun:test";
       test("a-fast",()=>expect(1).toBe(1));
       test("a-slow",async()=>{await Bun.sleep(600);expect(1).toBe(1);});`,
    "b.test.js": `import {test,expect} from "bun:test";
       test("b-fast",()=>expect(1).toBe(1));
       test("b-slow",async()=>{await Bun.sleep(600);expect(1).toBe(1);});`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });

  const t0 = performance.now();
  let firstFastAt = 0;
  let firstSlowAt = 0;
  let acc = "";
  for await (const chunk of proc.stderr) {
    acc += new TextDecoder().decode(chunk);
    const now = performance.now() - t0;
    if (!firstFastAt && /\(pass\) [ab]-fast/.test(acc)) firstFastAt = now;
    if (!firstSlowAt && /\(pass\) [ab]-slow/.test(acc)) firstSlowAt = now;
    if (firstFastAt && firstSlowAt) break;
  }
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

  expect(stdout).toContain("PARALLEL");
  expect(firstFastAt).toBeGreaterThan(0);
  expect(firstSlowAt).toBeGreaterThan(0);
  // The slow result cannot arrive before ~600ms, so this proves the fast
  // result was not held back waiting for it.
  expect(firstFastAt).toBeLessThan(firstSlowAt - 300);
  expect(exitCode).toBe(0);
});

test("--parallel aggregates failure summary across workers", async () => {
  // 25+ passes so the end-of-run "N tests failed:" repeat section prints.
  const files: Record<string, string> = {};
  for (let i = 0; i < 24; i++) {
    files[`ok${i}.test.js`] = `import {test,expect} from "bun:test"; test("ok${i}",()=>expect(1).toBe(1));`;
  }
  files["bad.test.js"] = `import {test,expect} from "bun:test"; test("uniquefail",()=>expect(1).toBe(2));`;
  using dir = tempDir("parallel-repeat", files);

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=4"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout).toContain("PARALLEL");
  expect(stderr).toContain("24 pass");
  expect(stderr).toContain("1 fail");
  // The repeat-at-end section reprints the failure line (so it appears twice).
  const occurrences = stderr.split("uniquefail").length - 1;
  expect(occurrences).toBeGreaterThanOrEqual(2);
  expect(exitCode).toBe(1);
});

test("--parallel --reporter=junit produces a merged report covering all files", async () => {
  using dir = tempDir("parallel-junit", {
    "a.test.js": `import {test,expect} from "bun:test"; test("ta",()=>expect(1).toBe(1));`,
    "b.test.js": `import {test,expect} from "bun:test"; test("tb",()=>expect(1).toBe(1));`,
    "c.test.js": `import {test,expect} from "bun:test"; test("tc",()=>expect(1).toBe(2));`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", "--reporter=junit", "--reporter-outfile=out.xml"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toContain("PARALLEL");

  const xml = await Bun.file(String(dir) + "/out.xml").text();
  expect(xml).toContain('<testsuites name="bun test"');
  expect(xml).toContain("</testsuites>");
  // All three files' suites present.
  expect(xml).toContain("a.test.js");
  expect(xml).toContain("b.test.js");
  expect(xml).toContain("c.test.js");
  // All three test cases present.
  expect(xml).toContain('name="ta"');
  expect(xml).toContain('name="tb"');
  expect(xml).toContain('name="tc"');
  // Exactly one outer testsuites element (not one per worker).
  expect(xml.split("<testsuites ").length - 1).toBe(1);
  expect(xml.split("</testsuites>").length - 1).toBe(1);
  expect(exitCode).toBe(1);
});

test("--parallel --reporter=junit writes the same document as a serial run", async () => {
  const files = {
    "a.test.js": `import {test,expect,describe} from "bun:test";
      describe("outer", () => {
        describe("inner", () => {
          test("passes", () => expect(1).toBe(1));
          test("fails", () => expect(1).toBe(2));
        });
        test.skip("skipped", () => {});
        test.todo("todo");
      });
      test("top level", () => expect(1).toBe(1));`,
    "b.test.js": `import {test,expect} from "bun:test"; test("tb <needs> & 'escaping'", () => expect(1).toBe(1));`,
  };
  using dir = tempDir("parallel-junit-parity", files);
  const run = async (name: string, ...extra: string[]) => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", ...extra, "--reporter=junit", `--reporter-outfile=${name}.xml`],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("3 pass");
    expect(stderr).toContain("1 fail");
    expect(exitCode).toBe(1);
    const xml = await Bun.file(`${dir}/${name}.xml`).text();
    // Per-file <testsuite> blocks keyed by file, with timings and hostname masked.
    const suites: Record<string, string> = {};
    for (const m of xml
      .replace(/ (time|hostname|timestamp)="[^"]*"/g, "")
      .matchAll(/^  <testsuite name="([^"]+)"[^]*?^  <\/testsuite>\n/gm)) {
      suites[m[1]] = m[0];
    }
    const header = xml.match(/<testsuites [^>]*>/)![0].replace(/ time="[^"]*"/, "");
    return { stdout, exitCode, suites, header };
  };
  const serial = await run("serial");
  const parallel = await run("parallel", "--parallel=2");
  expect(serial.stdout).not.toContain("PARALLEL");
  expect(parallel.stdout).toContain("PARALLEL");
  expect(Object.keys(serial.suites).sort()).toEqual(["a.test.js", "b.test.js"]);
  expect(parallel.suites).toEqual(serial.suites);
  expect(parallel.header).toEqual(serial.header);
  // The failure detail captured in the worker made it across.
  expect(parallel.suites["a.test.js"]).toContain(
    '<failure type="AssertionError" message="expect(received).toBe(expected)',
  );
  expect(parallel.suites["a.test.js"]).toMatch(/<testsuite name="inner"[^>]* line="\d+"/);
});

test("--parallel --reporter=junit keeps the suites of files a worker finished before it crashed", async () => {
  using dir = tempDir("parallel-junit-crash", {
    "aslow.test.js": `import {test,expect} from "bun:test"; test("slow", async () => { await Bun.sleep(400); expect(1).toBe(1); });`,
    "pass.test.js": `import {test,expect} from "bun:test"; test("finished before the crash", () => expect(1).toBe(1));`,
    "zcrash.test.js": `import {test} from "bun:test"; test("boom", () => process.exit(7));`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", "--reporter=junit", "--reporter-outfile=out.xml"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const xml = await Bun.file(String(dir) + "/out.xml").text();
  expect(xml).toContain('name="finished before the crash"');
  expect(xml).toContain("pass.test.js");
  expect(xml).toContain("aslow.test.js");
  expect(xml).toContain("zcrash.test.js");
  expect(xml).toContain("worker process crashed");
  expect(xml.split("<testsuites ").length - 1).toBe(1);
  expect(xml.split("</testsuites>").length - 1).toBe(1);
  expect(exitCode).toBe(1);
});

test("--parallel --reporter=junit carries a large per-file report intact over IPC", async () => {
  const cases = 4000;
  const pad = Buffer.alloc(240, "x").toString();
  using dir = tempDir("parallel-junit-large", {
    "big.test.js": `import {test,expect} from "bun:test";
      const pad = ${JSON.stringify(pad)};
      for (let i = 0; i < ${cases}; i++) test("big-" + i + "-" + pad, () => expect(1).toBe(1));`,
    "other.test.js": `import {test,expect} from "bun:test"; test("other", () => expect(1).toBe(1));`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", "--reporter=junit", "--reporter-outfile=out.xml"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const xml = await Bun.file(String(dir) + "/out.xml").text();
  expect(xml.length).toBeGreaterThan(1024 * 1024); // genuinely a multi-MB report
  expect(xml.split('<testcase name="big-').length - 1).toBe(cases);
  expect(xml).toContain('name="other"');
  expect(xml.split("<testsuites ").length - 1).toBe(1);
  expect(xml.split("</testsuites>").length - 1).toBe(1);
  expect(exitCode).toBe(0);
});

test("--parallel --coverage merges LCOV across workers", async () => {
  using dir = tempDir("parallel-coverage-lcov", {
    "shared.js": `export function hit() { return 1; }\nexport function miss() { return 2; }\n`,
    "only-a.js": `export function fa() { return 1; }\n`,
    "a.test.js": `import {test,expect} from "bun:test"; import {hit} from "./shared.js"; import {fa} from "./only-a.js"; test("a",()=>expect(hit()+fa()).toBe(2));`,
    "b.test.js": `import {test,expect} from "bun:test"; import {hit} from "./shared.js"; test("b",()=>expect(hit()).toBe(1));`,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", "--coverage", "--coverage-reporter=lcov", "--coverage-dir=./cov"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toContain("PARALLEL");
  expect(stderr).not.toContain("not yet aggregated");

  const lcov = await Bun.file(String(dir) + "/cov/lcov.info").text();
  // Both source files present, each exactly once (merged, not duplicated per worker).
  expect(lcov.match(/^SF:shared\.js$/gm)?.length).toBe(1);
  expect(lcov.match(/^SF:only-a\.js$/gm)?.length).toBe(1);
  // shared.js was loaded by both workers; merged DA hit counts must be > what
  // a single worker reports. We just assert the line was hit (>0).
  const sharedRecord = lcov.split("end_of_record").find(r => r.includes("SF:shared.js"))!;
  const da1 = sharedRecord.match(/^DA:1,(\d+)$/m);
  expect(da1).not.toBeNull();
  expect(Number(da1![1])).toBeGreaterThan(0);
  // LH/LF recomputed from merged DA.
  expect(sharedRecord).toMatch(/^LF:\d+$/m);
  expect(sharedRecord).toMatch(/^LH:\d+$/m);
  expect(exitCode).toBe(0);
});

test("--parallel --coverage prints merged text table", async () => {
  using dir = tempDir("parallel-coverage-text", {
    "lib-a.js": `export function used() { return 1; }\nexport function unused() { return 2; }\n`,
    "lib-b.js": `export function go() { return 3; }\n`,
    "a.test.js": `import {test,expect} from "bun:test"; import {used} from "./lib-a.js"; test("a",()=>expect(used()).toBe(1));`,
    "b.test.js": `import {test,expect} from "bun:test"; import {go} from "./lib-b.js"; test("b",()=>expect(go()).toBe(3));`,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", "--coverage", "--coverage-reporter=text"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout).toContain("PARALLEL");
  // Table header + both source files present with a numeric % Lines column.
  expect(stderr).toContain("% Funcs");
  expect(stderr).toContain("% Lines");
  expect(stderr).toMatch(/lib-a\.js\s+\|\s+\d+\.\d+\s+\|\s+\d+\.\d+/);
  expect(stderr).toMatch(/lib-b\.js\s+\|\s+\d+\.\d+\s+\|\s+\d+\.\d+/);
  expect(stderr).toContain("All files");
  expect(exitCode).toBe(0);
});

test.each([
  ["lcov", "--parallel=2"],
  ["text", "--parallel=2"],
  ["lcov", ""],
  ["text", ""],
])("--coverage --coverage-reporter=%s %s enforces coverageThreshold", async (reporter, mode) => {
  using dir = tempDir("parallel-coverage-threshold", {
    "bunfig.toml": `[test]\ncoverageThreshold = 0.9\ncoverageSkipTestFiles = true\n`,
    "lib.js": `export function used() { return 1; }\nexport function unused() { return 2; }\nexport function alsoUnused() { return 3; }\n`,
    "a.test.js": `import {test,expect} from "bun:test"; import {used} from "./lib.js"; test("a",()=>expect(used()).toBe(1));`,
    "b.test.js": `import {test,expect} from "bun:test"; import {used} from "./lib.js"; test("b",()=>expect(used()).toBe(1));`,
  });
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "test",
      ...(mode ? [mode] : []),
      "--coverage",
      `--coverage-reporter=${reporter}`,
      "--coverage-dir=./cov",
    ],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.includes("PARALLEL")).toBe(mode !== "");
  expect(stderr).toContain("2 pass");
  // lib.js has 1/3 functions covered → below 0.9 threshold → must fail.
  expect(exitCode).toBe(1);
});

test("--parallel --dots prints one status character per test", async () => {
  using dir = tempDir("parallel-dots", {
    "a.test.js": `import {test,expect} from "bun:test";
      test("a1",()=>expect(1).toBe(1));
      test("a2",()=>expect(1).toBe(1));
      test.skip("a3",()=>{});
      test("a4",()=>expect(1).toBe(2));`,
    "b.test.js": `import {test,expect} from "bun:test";
      test("b1",()=>expect(1).toBe(1));
      test("b2",()=>expect(1).toBe(1));
      test("b3",()=>expect(1).toBe(1));
      test("b4",()=>expect(1).toBe(1));`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", "--dots"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toContain("a.test.js:");
  expect(stderr).not.toContain("b.test.js:");
  // 7 dots (6 pass + 1 skip), no per-test "(pass) name" lines for them.
  expect(stderr.match(/\./g)!.length).toBeGreaterThanOrEqual(7);
  expect(stderr).not.toMatch(/\(pass\)/);
  // The fail prints a full status line.
  expect(stderr).toContain("a4");
  expect(stderr).toContain("6 pass");
  expect(stderr).toContain("1 skip");
  expect(stderr).toContain("1 fail");
  expect(exitCode).toBe(1);
});

test("--parallel prints what a file printed under that file's name", async () => {
  const files: Record<string, string> = {};
  for (let i = 10; i < 50; i++) {
    files[`f${i}.test.js`] = `import {test} from "bun:test";
      test("fails", () => { throw new Error("thrown in f${i}"); });
      test("logs", () => { console.log("logged in f${i}"); console.error("warned in f${i}"); });`;
  }
  using dir = tempDir("parallel-output-of-a-file", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=4"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

  let file = "";
  let count = 0;
  const misplaced: string[] = [];
  for (const line of stderr.split("\n")) {
    const printed = line.match(/^(?:error: thrown|logged|warned) in (f\d+)$/);
    file = line.match(/^(f\d+)\.test\.js:$/)?.[1] ?? file;
    if (!printed) continue;
    count++;
    if (printed[1] !== file) misplaced.push(`"${line}" under ${file}`);
  }
  expect(misplaced).toEqual([]);
  expect(count).toBe(120);
  expect(exitCode).toBe(1);
});

test.skipIf(!isWindows)("--parallel keeps writes that are larger than the pipe", async () => {
  const fixture = `import {test} from "bun:test";
    const line = Buffer.alloc(70_000, "#").toString();
    for (let i = 0; i < 300; i++) test("t" + i, () => console.log(line));`;
  using dir = tempDir("parallel-large-output", { "a.test.js": fixture, "b.test.js": fixture });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2"],
    env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "ignore",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  // The report is shorter than one line.
  expect(Math.floor(stderr.length / 70_000)).toBe(2 * 300);
  expect(exitCode).toBe(0);
});

test("--parallel never interleaves console output across files", async () => {
  // Two files, each test logs a marker then sleeps so the other worker has
  // time to also log. Buffered-per-test flush means a MARK line is always
  // immediately followed by its own (pass) line, never another file's MARK.
  const body = (tag: string) =>
    `import {test,expect} from "bun:test"; import {appendFileSync} from "fs";
     for (let i=0;i<3;i++) test("${tag}"+i, async()=>{ appendFileSync(process.env.PIDS, process.pid+"\\n"); console.error("MARK-${tag}-"+i); await Bun.sleep(300); expect(1).toBe(1); });`;
  using dir = tempDir("parallel-no-interleave", { "a.test.js": body("a"), "b.test.js": body("b") });
  const pids = String(dir) + "/pids.txt";
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2"],
    env: { ...bunEnv, PIDS: pids, BUN_TEST_PARALLEL_SCALE_MS: "0" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  // Serial execution would trivially avoid interleaving; assert the two files
  // actually ran in different processes so the test proves something.
  expect(new Set((await Bun.file(pids).text()).trim().split("\n")).size).toBe(2);

  for (let i = 0; i < 3; i++) {
    expect(stderr).toContain(`MARK-a-${i}`);
    expect(stderr).toContain(`MARK-b-${i}`);
  }
  // Any line immediately after a MARK-a-* line is either an a-file header,
  // an a-test (pass) line, or another MARK-a — never b's content.
  const lines = stderr.split("\n");
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i].startsWith("MARK-a-")) {
      expect(lines[i + 1].startsWith("MARK-b-")).toBe(false);
    }
    if (lines[i].startsWith("MARK-b-")) {
      expect(lines[i + 1].startsWith("MARK-a-")).toBe(false);
    }
  }
  expect(stderr).toContain("6 pass");
  expect(exitCode).toBe(0);
});

test("--parallel lazily scales workers based on file duration", async () => {
  // Each test file appends its PID so we can count distinct worker processes.
  const run = async (name: string, scaleMs: number, wait: string) => {
    const body = `import {test,expect} from "bun:test"; import {appendFileSync,readFileSync} from "fs";
      appendFileSync(process.env.PIDS, process.pid+"\\n"); ${wait}
      test("t", () => expect(1).toBe(1));`;
    using dir = tempDir(name, { "a.test.js": body, "b.test.js": body, "c.test.js": body, "d.test.js": body });
    const pids = String(dir) + "/pids.txt";
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--parallel=4"],
      env: { ...bunEnv, PIDS: pids, BUN_TEST_PARALLEL_SCALE_MS: String(scaleMs) },
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stderr, exitCode, pids: new Set((await Bun.file(pids).text()).trim().split("\n")) };
  };

  // Huge threshold: every file finishes within it, on a loaded machine too, so the coordinator never spawns a second
  // worker. The files are busy for longer than the production threshold of 5ms.
  {
    const r = await run("parallel-lazy-fast", 1000000, "await Bun.sleep(20);");
    expect(r.stderr).toContain("4 pass");
    expect(r.pids.size).toBe(1);
    expect(r.exitCode).toBe(0);
  }

  // Every file is busy until all four have begun, so each of them needs a worker of its own. The first one exceeds the
  // threshold, and the coordinator spawns the remaining workers. If it did not, the run would not end.
  {
    const haveBegun = `readFileSync(process.env.PIDS, "utf8").trim().split("\\n").length`;
    const r = await run("parallel-lazy-slow", 50, `while (${haveBegun} < 4) await Bun.sleep(1);`);
    expect(r.stderr).toContain("4 pass");
    expect(r.pids.size).toBe(4);
    expect(r.exitCode).toBe(0);
  }
});

test("--parallel partitions by directory and steals from the end", async () => {
  // 4 dirs × 4 files, slow enough that scale-up fires before any worker
  // exhausts its own chunk. With K=4 each worker's initial chunk is one
  // directory; the assertion is that each directory's first-dispatched file
  // ran on a distinct PID (i.e. files were not round-robined across workers).
  const body = `import {test,expect} from "bun:test"; import {appendFileSync} from "fs";
    test("t", async () => {
      appendFileSync(process.env.LOG, JSON.stringify({pid: process.pid, file: import.meta.path}) + "\\n");
      await Bun.sleep(150);
      expect(1).toBe(1);
    });`;
  const files: Record<string, string> = {};
  for (const d of ["a", "b", "c", "d"]) for (let i = 0; i < 4; i++) files[`${d}/${d}${i}.test.js`] = body;
  using dir = tempDir("parallel-affinity", files);
  const log = String(dir) + "/log.ndjson";
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=4"],
    env: { ...bunEnv, LOG: log, BUN_TEST_PARALLEL_SCALE_MS: "0" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toContain("PARALLEL");
  expect(stderr).toContain("16 pass");

  type Row = { pid: number; file: string };
  const rows: Row[] = (await Bun.file(log).text())
    .trim()
    .split("\n")
    .map(l => JSON.parse(l));
  const dirOf = (r: Row) => r.file.replaceAll("\\", "/").split("/").slice(-2, -1)[0]!;
  const byPid = new Map<number, Row[]>();
  for (const r of rows) (byPid.get(r.pid) ?? byPid.set(r.pid, []).get(r.pid)!).push(r);

  // Each worker's first file is from a distinct directory (range partitioning,
  // not round-robin). With the old single-queue model, the first 4 dispatches
  // would all be a/ files (one per worker) so this set would have size 1.
  const firstDirs = new Set([...byPid.values()].map(runs => dirOf(runs[0]!)));
  expect(firstDirs.size).toBe(byPid.size);
  expect(exitCode).toBe(0);
});

test("--parallel work-stealing balances an uneven directory split", async () => {
  // 8 slow files under a/, 1 fast file each under b/, c/, d/. Sorted indices:
  // a0..a7, b0, c0, d0. With K=4 the ranges are [0,2),[2,5),[5,8),[8,11), so
  // worker 3 owns the three fast files and finishes first. It then steals
  // from the back of the largest a-range. Assertions: all 11 complete, and the
  // PID that ran d/ also ran at least one a/ file (the steal).
  // An a/ file ends once all four workers are in one.
  const slow = `import {test} from "bun:test"; import {appendFileSync, mkdirSync, readdirSync} from "fs";
    test("t", async () => {
      appendFileSync(process.env.LOG, JSON.stringify({pid: process.pid, file: import.meta.path}) + "\\n");
      mkdirSync("in-a/" + process.pid, { recursive: true });
      while (readdirSync("in-a").length < 4) await Bun.sleep(5);
    }, 30_000);`;
  const fast = `import {test,expect} from "bun:test"; import {appendFileSync} from "fs";
    test("t", () => { appendFileSync(process.env.LOG, JSON.stringify({pid: process.pid, file: import.meta.path}) + "\\n"); expect(1).toBe(1); });`;
  const files: Record<string, string> = {};
  for (let i = 0; i < 8; i++) files[`a/a${i}.test.js`] = slow;
  files["b/b0.test.js"] = fast;
  files["c/c0.test.js"] = fast;
  files["d/d0.test.js"] = fast;
  using dir = tempDir("parallel-steal", files);
  const log = String(dir) + "/log.ndjson";
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=4"],
    env: { ...bunEnv, LOG: log, BUN_TEST_PARALLEL_SCALE_MS: "0" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toContain("PARALLEL");
  expect(stderr).toContain("11 pass");
  expect(stderr).toContain("0 fail");

  type Row = { pid: number; file: string };
  const rows: Row[] = (await Bun.file(log).text())
    .trim()
    .split("\n")
    .map(l => JSON.parse(l));
  // The PID that ran b0/c0/d0 (worker 3's chunk) must also appear on at least
  // one a/ file — that's the steal.
  const norm = (s: string) => s.replaceAll("\\", "/");
  const fastPid = rows.find(r => norm(r.file).includes("/d/"))!.pid;
  const aRows = rows.filter(r => norm(r.file).includes("/a/"));
  expect(aRows.length).toBe(8);
  expect(aRows.some(r => r.pid === fastPid)).toBe(true);
  expect(exitCode).toBe(0);
});

describe.concurrent.each([[[]], [["--parallel=2"]]])("bun test %j fails if it cannot write", flags => {
  /** `left` names the files to read afterwards. */
  async function run(files: Record<string, string>, args: string[] = [], left: string[] = []) {
    using dir = tempDir("test-cannot-write", {
      "b.test.js": `test("b", () => { expect(1).toMatchSnapshot(); expect(2).toMatchSnapshot(); });`,
      ...files,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", ...flags, ...args],
      env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0", CI: "false" },
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    const read = (name: string) => readFileSync(path.join(String(dir), name), "utf8");
    expect(stderr).toContain(" 2 pass\n 0 fail\n");
    expect(read("__snapshots__/b.test.js.snap")).toBe(
      `${header}\nexports[\`b 1\`] = \`1\`;\n\nexports[\`b 2\`] = \`2\`;\n`,
    );
    return {
      stderr: normalizeBunSnapshot(stderr, dir),
      left: Object.fromEntries(left.map(it => [it, read(it)])),
      exitCode,
    };
  }
  const header = "// Bun Snapshot v1, https://bun.sh/docs/test/snapshots\n";
  const tooLarge = () => ({
    "large.js": `
      import { dlopen, ptr } from "bun:ffi";
      const libc = dlopen(${JSON.stringify(libcPathForDlopen())}, { setrlimit: { args: ["int", "ptr"], returns: "int" } });
      const RLIMIT_FSIZE = 1;
      libc.symbols.setrlimit(RLIMIT_FSIZE, ptr(new BigUint64Array([4096n, 4096n])));
      export default Buffer.alloc(5000, "a").toString();
    `,
  });
  const takesThePlace = { "a.test.js": `test("a", () => { require("fs").mkdirSync("report"); });` };

  test("an inline snapshot", async () => {
    const { stderr, exitCode } = await run({
      "a.test.js": `test("a", () => { for (const it of [1, 2]) expect(it).toMatchInlineSnapshot(); });`,
    });
    expect(stderr).toContain("Multiple inline snapshots on the same line must all have the same value");
    expect(exitCode).toBe(1);
  });

  test("an inline snapshot to a file that no longer parses", async () => {
    const { stderr, exitCode } = await run({
      "a.test.js": `test("a", () => {
        expect(1).toMatchInlineSnapshot();
        const text = require("fs").readFileSync(__filename, "utf8");
        require("fs").writeFileSync(__filename, text.replace("Snapshot()", 'Snapshot("'));
      });`,
    });
    expect(stderr).toContain("Failed to update inline snapshots");
    expect(exitCode).toBe(1);
  });

  test("a sorted .snap file", async () => {
    const { stderr, left, exitCode } = await run(
      {
        "a.test.js": `import { expect, test } from "vitest"; test("a", () => {
          expect(1).toMatchSnapshot();
          require("fs").rmSync("__snapshots__/a.test.js.snap");
          require("fs").mkdirSync("__snapshots__/a.test.js.snap");
        });`,
      },
      ["--reporter=junit", "--reporter-outfile=junit.xml"],
      ["junit.xml"],
    );
    expect(stderr).toContain(`error: Failed to write snapshots to "<dir>/__snapshots__/a.test.js.snap": E`);
    expect(stderr).toContain(" 0 fail\n 1 error\n");
    expect(left["junit.xml"].match(/<testsuite name="[^"]*"| failures="\d+"/g)).toEqual([
      ` failures="1"`,
      `<testsuite name="a.test.js"`,
      ` failures="1"`,
      `<testsuite name="b.test.js"`,
      ` failures="0"`,
    ]);
    expect(exitCode).toBe(1);
  });

  test.skipIf(isWindows).each([
    ["bun:test", header, []],
    ["bun:test", header, ["-u"]],
    ["vitest", "// Vitest Snapshot v1, https://vitest.dev/guide/snapshot.html\n", []],
  ])("all of a .snap file of %s, and leaves it as it was (%#)", async (runner, header, args) => {
    const snap = { "__snapshots__/a.test.js.snap": `${header}\nexports[\`old 1\`] = \`1\`;\n` };
    const { stderr, left, exitCode } = await run(
      {
        "a.test.js": `import { expect, test } from "${runner}"; import large from "./large.js";
          test("a", () => expect(large).toMatchSnapshot());`,
        ...tooLarge(),
        ...snap,
      },
      args,
      Object.keys(snap),
    );
    expect(stderr).toContain(`error: Failed to write snapshots to "<dir>/__snapshots__/a.test.js.snap": EFBIG`);
    expect(left).toEqual(snap);
    expect(exitCode).toBe(1);
  });

  const sealed = (seal: number) => ({
    "sealed.js": `
      import { dlopen } from "bun:ffi";
      import { rmSync, symlinkSync, writeSync } from "fs";
      const libc = dlopen(${JSON.stringify(libcPathForDlopen())}, {
        memfd_create: { args: ["ptr", "u32"], returns: "int" },
        fcntl: { args: ["int", "int", "int"], returns: "int" },
      });
      const [MFD_ALLOW_SEALING, F_ADD_SEALS] = [2, 1033];
      export default (path, text) => {
        const fd = libc.symbols.memfd_create(Buffer.from("sealed\\0"), MFD_ALLOW_SEALING);
        writeSync(fd, text);
        libc.symbols.fcntl(fd, F_ADD_SEALS, ${seal});
        rmSync(path, { force: true });
        symlinkSync("/proc/self/fd/" + fd, path);
      };
    `,
  });
  const [F_SEAL_SHRINK, F_SEAL_WRITE] = [2, 8];

  test.skipIf(!isLinux).each([
    [F_SEAL_SHRINK, "EFBIG", [`Failed to undo the partial write to "<dir>/__snapshots__/a.test.js.snap": EPERM`]],
    [F_SEAL_WRITE, "EPERM", []],
  ])("all of a .snap file, and says if it is not as it was (%#)", async (seal, code, notUndone) => {
    const { stderr, exitCode } = await run({
      "a.test.js": `import large from "./large.js"; import seal from "./sealed.js";
        seal("__snapshots__/a.test.js.snap", ${JSON.stringify(header)});
        test("a", () => expect(large).toMatchSnapshot());`,
      "__snapshots__/keep": "",
      ...tooLarge(),
      ...sealed(seal),
    });
    expect(stderr.match(/Failed to .*/g)).toEqual([
      `Failed to write snapshots to "<dir>/__snapshots__/a.test.js.snap": ${code}`,
      ...notUndone,
    ]);
    expect(exitCode).toBe(1);
  });

  test.skipIf(!isLinux)("all of a file snapshot that is not as it was, though the test expects the error", async () => {
    const { stderr, left, exitCode } = await run(
      {
        "a.test.js": `import { expect, test } from "vitest";
          import large from "./large.js"; import seal from "./sealed.js";
          seal("a.txt", "old");
          test.fails("a", () => expect(large).toMatchFileSnapshot("a.txt"));`,
        ...tooLarge(),
        ...sealed(F_SEAL_SHRINK),
      },
      ["-u", "--reporter=junit", "--reporter-outfile=junit.xml"],
      ["junit.xml"],
    );
    expect(stderr).toContain(`error: Failed to undo the partial write to "<dir>/a.txt": EPERM`);
    expect(stderr).toContain(" 0 fail\n 1 error\n");
    expect(left["junit.xml"]).toContain(`message="Failed to undo the partial write to `);
    expect(exitCode).toBe(1);
  });

  test.skipIf(!isLinux)("all of an inline snapshot, and says that the test file is not as it was", async () => {
    const { stderr, exitCode } = await run({
      "a.test.js": `import large from "./large.js"; import seal from "./sealed.js";
        seal(__filename, require("fs").readFileSync(__filename));
        test("a", () => expect(large).toMatchInlineSnapshot());`,
      ...tooLarge(),
      ...sealed(F_SEAL_SHRINK),
    });
    expect(stderr.match(/Failed to .*/g)).toEqual([
      "Failed to update inline snapshot: Write file error: EFBIG",
      `Failed to undo the partial write to "<dir>/a.test.js": EPERM`,
    ]);
    expect(exitCode).toBe(1);
  });

  test.skipIf(isWindows)("all of an inline snapshot, and leaves the test file as it was", async () => {
    const files = {
      "a.test.js": `import large from "./large.js"; test("a", () => expect(large).toMatchInlineSnapshot());`,
    };
    const { stderr, left, exitCode } = await run({ ...files, ...tooLarge() }, [], ["a.test.js"]);
    expect(stderr).toContain("Failed to update inline snapshot: Write file error: EFBIG");
    expect(left).toEqual(files);
    expect(exitCode).toBe(1);
  });

  test.skipIf(isWindows)("all of a file snapshot, and leaves it as it was (the test expects the error)", async () => {
    const { left, exitCode } = await run(
      {
        "a.test.js": `import { expect, test } from "vitest"; import large from "./large.js";
          test("a", async () => {
            for (const name of ["a.txt", "empty.txt", "new.txt"])
              await expect(async () => expect(large).toMatchFileSnapshot(name)).rejects.toThrow("EFBIG");
            expect(["empty.txt", "new.txt"].map(require("fs").existsSync)).toEqual([true, false]);
          });`,
        "a.txt": "old",
        "empty.txt": "",
        ...tooLarge(),
      },
      ["-u"],
      ["a.txt"],
    );
    expect(left).toEqual({ "a.txt": "old" });
    expect(exitCode).toBe(0);
  });

  // Windows drops the slash.
  test.each(isWindows ? ["report"] : ["report", "missing/"])("the JUnit report to %s", async outfile => {
    const { stderr, exitCode } = await run(takesThePlace, ["--reporter=junit", "--reporter-outfile=" + outfile]);
    expect(stderr).toContain("Failed to write JUnit report to " + outfile);
    expect(exitCode).toBe(1);
  });

  test("the timings", async () => {
    const { stderr, exitCode } = await run(takesThePlace, ["--timings=report", "--update-timings"]);
    expect(stderr).toContain("Failed to write --timings file report");
    expect(exitCode).toBe(1);
  });

  test("lcov.info", async () => {
    const { stderr, exitCode } = await run(
      { "a.test.js": `import "./lib.js"; test("a", () => {});`, "lib.js": "", "coverage/lcov.info/a": "" },
      ["--coverage", "--coverage-reporter=lcov"],
    );
    expect(stderr).toContain("Failed to write lcov.info");
    expect(exitCode).toBe(1);
  });
});

test.concurrent("a file that no longer parses costs no other file its inline snapshots", async () => {
  const good = `test("t", () => expect(1).toMatchInlineSnapshot());`;
  const bad = `test("t", () => {
    expect(1).toMatchInlineSnapshot();
    const text = require("fs").readFileSync(__filename, "utf8");
    require("fs").writeFileSync(__filename, text.replace("Snapshot()", 'Snapshot("'));
  });`;
  using dir = tempDir("test-inline-after-error", {
    "a.test.js": good,
    "b.test.js": bad,
    "c.test.js": good,
    "d.test.js": bad,
    "e.test.js": good,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test"],
    env: { ...bunEnv, CI: "false" },
    cwd: String(dir),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr.match(/Failed to update inline snapshots/g)).toHaveLength(2);
  expect([..."ace"].map(name => readFileSync(path.join(String(dir), name + ".test.js"), "utf8"))).toEqual(
    Array(3).fill(good.replace("Snapshot()", "Snapshot(`1`)")),
  );
  expect(exitCode).toBe(1);
});

test.concurrent.each([[[]], [["--parallel=2"]]])(
  "bun test %j reports from where it started after process.chdir()",
  async flags => {
    using dir = tempDir("test-chdir", {
      "a.test.js": `import "./lib.js"; test("a", () => process.chdir(__dirname + "/sub"));`,
      "b.test.js": `test("b", () => { process.chdir(__dirname + "/sub"); throw new Error("b"); });`,
      "lib.js": "export {};",
      "ignored.js": "export {};",
      "c.test.js": `import "./ignored.js"; test("c", () => process.chdir(__dirname + "/sub"));`,
      "bunfig.toml": `[test]\ncoverageSkipTestFiles = true\ncoveragePathIgnorePatterns = ["ignored.js"]`,
      "sub": {},
    });
    const reports = ["--reporter=junit", "--reporter-outfile=junit.xml", "--timings=t.json", "--update-timings"];
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", ...flags, ...reports, "--coverage", "--coverage-reporter=lcov"],
      env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0" },
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    const read = (name: string) => readFileSync(path.join(String(dir), name), "utf8");
    const names = ["a.test.js", "b.test.js", "c.test.js"];

    expect(stderr).toMatch(/^b\.test\.js:$/m);
    expect(read("junit.xml").match(/(?<=<testsuite name=")[^"]*/g)).toEqual(names);
    expect(read("junit.xml")).toMatch(/at (.* \()?b\.test\.js:1:/);
    expect(Object.keys(JSON.parse(read("t.json")).files).sort()).toEqual(names);
    expect(read("coverage/lcov.info").match(/^SF:.*/gm)).toEqual(["SF:lib.js"]);
    expect(exitCode).toBe(1);
  },
);

test.concurrent.skipIf(isWindows)("the path of a report follows a link before it goes up", async () => {
  using dir = tempDir("test-report-behind-link", { "a.test.js": `test("a", () => {});`, "real/sub": {} });
  symlinkSync("real/sub", path.join(String(dir), "link"));
  const reports = ["--reporter=junit", "--reporter-outfile=link/../junit.xml", "--timings=link/../t.json"];
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", ...reports, "--update-timings"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "ignore",
    stderr: "ignore",
  });
  const exitCode = await proc.exited;
  expect([...new Bun.Glob("**/{junit.xml,t.json}").scanSync(String(dir))].sort()).toEqual([
    "real/junit.xml",
    "real/t.json",
  ]);
  expect(exitCode).toBe(0);
});

test("--parallel writes new snapshots from every worker", async () => {
  const body = (n: number) =>
    `import {test,expect} from "bun:test"; test("snap",()=>expect("value-${n}").toMatchSnapshot());`;
  using dir = tempDir("parallel-snapshots", {
    "a.test.js": body(1),
    "b.test.js": body(2),
    "c.test.js": body(3),
    "d.test.js": body(4),
  });

  // First run creates snapshots; with 4 workers each worker's only file is its
  // last file, so this exercises the explicit flush before worker exit.
  await using first = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=4", "--update-snapshots"],
    env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0", CI: "false" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout1, stderr1, code1] = await Promise.all([first.stdout.text(), first.stderr.text(), first.exited]);
  expect(stdout1).toContain("PARALLEL");
  expect(stderr1).toContain("4 pass");
  expect(code1).toBe(0);

  for (const f of ["a", "b", "c", "d"]) {
    const snap = `${dir}/__snapshots__/${f}.test.js.snap`;
    expect(await Bun.file(snap).exists()).toBe(true);
  }

  // Second run must pass against the snapshots written by the first.
  await using second = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=4"],
    env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0", CI: "false" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout2, stderr2, code2] = await Promise.all([second.stdout.text(), second.stderr.text(), second.exited]);
  expect(stdout2).toContain("PARALLEL");
  expect(stderr2).toContain("4 pass");
  expect(stderr2).toContain("0 fail");
  expect(code2).toBe(0);
});

test("--parallel: a test producing a >64MB result line is truncated, not treated as a crash", async () => {
  // Test name just over the 64MB IPC frame limit → the per-test status line
  // itself exceeds it. The encoder must truncate so the receiver doesn't drop
  // the channel and mark the whole file as crashed.
  using dir = tempDir("parallel-huge-frame", {
    "huge.test.js": `import {test,expect} from "bun:test"; test("X".repeat(68_000_000),()=>expect(1).toBe(2));`,
    "ok.test.js": `import {test,expect} from "bun:test"; test("ok",()=>expect(1).toBe(1));`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2"],
    env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const result = await Promise.race([
    Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]),
    Bun.sleep(60000).then(() => "TIMEOUT" as const),
  ]);
  expect(result).not.toBe("TIMEOUT");
  const [stdout, stderr, exitCode] = result as [string, string, number];
  expect(stdout).toContain("PARALLEL");
  // The huge test failed normally (not "crashed"), the truncation marker is
  // present, and ok.test.js's pass survived on the other worker.
  expect(stderr).not.toContain("crashed");
  expect(stderr).toContain("[output truncated:");
  expect(stderr).toContain("1 pass");
  expect(stderr).toContain("1 fail");
  expect(exitCode).toBe(1);
}, 90_000);

test("--parallel: back-to-back huge result lines drain in linear time without corrupting the channel", async () => {
  // Two tests whose status lines each come in just under the 64MB IPC frame
  // cap, from the same worker. The second frame is queued while the first
  // backlog is still draining, so this exercises the write cursor, the
  // amortized compaction, and appends to a partially-sent backlog. The 60s
  // kill is the regression signal: draining the backlog by memmoving the
  // whole remainder after every partial write is quadratic in frame size,
  // and on macOS (~8KB socketpair buffers) one 64MB frame alone took ~90s
  // of memmove.
  const TITLE_LENGTH = 60_000_000;
  using dir = tempDir("parallel-huge-backlog", {
    "huge.test.js": `import {test,expect} from "bun:test";
      test(Buffer.alloc(${TITLE_LENGTH}, "A").toString(), () => expect(1).toBe(2));
      test(Buffer.alloc(${TITLE_LENGTH}, "B").toString(), () => expect(1).toBe(2));`,
    "ok.test.js": `import {test,expect} from "bun:test"; test("ok",()=>expect(1).toBe(1));`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2"],
    env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
    timeout: 60_000,
    killSignal: "SIGKILL",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toContain("PARALLEL");
  // Both huge tests failed normally: the channel survived both frames (no
  // worker "crashed"), both 60MB status lines arrived intact (each stays
  // just under the 64MB frame cap, so no truncation), and ok.test.js's pass
  // survived on the other worker.
  expect(stderr).not.toContain("crashed");
  // Each title must arrive as one contiguous run of exactly TITLE_LENGTH
  // characters: a shorter run (dropped bytes) leaves indexOf at -1, and a
  // longer run (duplicated bytes) puts the title's letter right after the
  // first match. Checked via index math so a failure doesn't dump 60MB
  // strings into the log.
  for (const letter of ["A", "B"]) {
    const title = Buffer.alloc(TITLE_LENGTH, letter).toString();
    const start = stderr.indexOf(title);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(stderr[start + TITLE_LENGTH]).not.toBe(letter);
  }
  expect(stderr).toContain("1 pass");
  expect(stderr).toContain("2 fail");
  expect(proc.signalCode).toBeNull();
  expect(exitCode).toBe(1);
}, 90_000);

test("--parallel: a test writing garbage to fd 3 gets its worker killed and the run continues", async () => {
  const passing = (name: string) =>
    `import {test,expect} from "bun:test"; test(${JSON.stringify(name)},()=>expect(1).toBe(1));`;
  // Files are dispatched in sorted order: a-bad goes out first, so a-next is
  // still undispatched when its worker is killed and only runs if the run
  // carries on (respawn or a steal by the other worker).
  using dir = tempDir("parallel-hostile-fd3", {
    "a-bad.test.js": `import {test} from "bun:test"; import {writeSync} from "fs";
      test("bad",()=>{ writeSync(3, Buffer.from([0xff,0xff,0xff,0xff,0x42])); });`,
    "a-next.test.js": passing("next"),
    "b1.test.js": passing("b1"),
    "b2.test.js": passing("b2"),
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2"],
    env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toContain("PARALLEL");
  // fd 3 is the worker's IPC channel. The frame decoder rejects the bytes:
  // the coordinator kills that worker and says so, rather than printing the
  // status the kill produced (SIGKILL) or, when the kill was skipped, the
  // "exit code 0" of a worker that later shut itself down. Writing to the
  // channel is not a Bun crash, so the rest of the run still completes.
  expect(stderr).toContain("a-bad.test.js (worker killed: corrupt IPC frame, something wrote to fd 3)");
  expect(stderr).not.toContain("worker crashed");
  expect(stderr).not.toContain("Aborting");
  expect(stderr).not.toContain("retrying");
  expect(stderr).toContain("(pass) next");
  expect(stderr).toContain("(pass) b1");
  expect(stderr).toContain("(pass) b2");
  expect(stderr).toContain("\n 3 pass\n 1 fail\n");
  expect(stderr).toContain("Ran 4 tests across 4 files.");
  expect(exitCode).toBe(1);
});

// The coordinator is stopped meanwhile, so it finds a worker's last frame and its end together.
describe.skipIf(!isLinux)("--parallel: a worker that has exited gets no file", () => {
  const exitAfterTheFile = `setTimeout(() => process.exit(0));`;
  const exitAfterReady = `writeSync(3, Buffer.alloc(5)); process.exit(0);`;

  test.concurrent.each([
    ["after its file", exitAfterTheFile, {}, "3 pass\n 0 fail", 0],
    [
      "after its file, with the exit reported later",
      exitAfterTheFile,
      { BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1", BUN_GARBAGE_COLLECTOR_LEVEL: "0" },
      "3 pass\n 0 fail",
      0,
    ],
    ["after a Ready frame", exitAfterReady, {}, "1 fail", 1],
  ])("%s", async (_, exit, env, summary, expectedExitCode) => {
    using dir = tempDir("parallel-exited-worker", {
      "a.test.js": `import {test} from "bun:test"; import {existsSync, writeSync} from "fs";
        test("pid " + process.pid, () => {});
        test("last", () => { while (!existsSync("go")) Bun.sleepSync(1); ${exit} });`,
      "b.test.js": `import {test} from "bun:test"; test("b", () => {});`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--parallel=2", "--parallel-delay=1000000", "--no-isolate"],
      env: { ...bunEnv, ...env },
      cwd: String(dir),
      stderr: "pipe",
      stdout: "ignore",
    });
    let stderr = "";
    let resumed: Promise<void> | undefined;
    for await (const chunk of proc.stderr.pipeThrough(new TextDecoderStream())) {
      stderr += chunk;
      const worker = Number(/\(pass\) pid (\d+)/.exec(stderr)?.[1]);
      if (!worker) continue;
      resumed ??= (async () => {
        proc.kill("SIGSTOP");
        try {
          await untilEveryThreadIs("T", proc.pid);
          writeFileSync(path.join(String(dir), "go"), "");
          await untilEveryThreadIs("Z", worker);
        } finally {
          proc.kill("SIGCONT");
        }
      })();
    }
    await resumed;
    expect(stderr).not.toContain("b.test.js (worker crashed");
    expect(stderr).toContain("(pass) b");
    expect(stderr).toContain(summary);
    expect(await proc.exited).toBe(expectedExitCode);
  });
});

test.skipIf(!isWindows)("--parallel is idle while another process holds the channel of an exited worker", async () => {
  const holdMs = isDebug ? 3000 : 1000;
  using dir = tempDir("parallel-held-channel", {
    "a.test.js": `import {test} from "bun:test"; import {spawn} from "child_process";
      test("a", () => {
        spawn(process.execPath, ["-e", "Bun.sleepSync(${holdMs})"], { stdio: ["ignore", "ignore", "ignore", 3], detached: true });
        process.exit(0);
      });`,
    "b.test.js": `import {test} from "bun:test"; test("b", () => {});`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2"],
    env: bunEnv,
    cwd: String(dir),
    stdio: ["ignore", "ignore", "ignore"],
  });
  expect(await proc.exited).toBe(1);
  expect(Number(proc.resourceUsage()!.cpuTime.total)).toBeLessThan(holdMs * 500);
});

async function runOnOneWorker(dir: string, ...flags: string[]) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", "--parallel-delay=1000000", ...flags],
    env: bunEnv,
    cwd: dir,
    stderr: "pipe",
    stdout: "ignore",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  return { results: stderr.match(/^(\(pass\) \w+|✗ .*| \d+ (pass|fail))/gm), exitCode };
}

describe("--parallel: a frame that a test writes to fd 3", () => {
  test.concurrent("Ready does not take the place of the file that runs", async () => {
    using dir = tempDir("parallel-forged-ready", {
      "a.test.js": `import {test} from "bun:test"; import {writeSync} from "fs";
        test("a", () => { writeSync(3, Buffer.from([/* no payload */ 0, 0, 0, 0, /* Ready */ 0])); });`,
      "b.test.js": `import {test} from "bun:test"; test("b", () => {});`,
    });
    expect(await runOnOneWorker(String(dir))).toEqual({
      results: ["(pass) a", "(pass) b", " 2 pass", " 0 fail"],
      exitCode: 0,
    });
  });

  // On Windows the worker's own pending read on the pipe consumes the reply.
  test.concurrent.skipIf(isWindows)("Ready is answered with Shutdown when no file is left", async () => {
    using dir = tempDir("parallel-forged-ready-in-last-file", {
      "a.test.js": `import {test} from "bun:test"; test("a", () => {});`,
      "b.test.js": `import {expect, test} from "bun:test"; import {readSync, writeSync} from "fs";
        test("b", () => {
          writeSync(3, Buffer.from([/* no payload */ 0, 0, 0, 0, /* Ready */ 0]));
          const answer = Buffer.alloc(5);
          for (const deadline = performance.now() + 30_000; ; Bun.sleepSync(1)) {
            try {
              readSync(3, answer);
              break;
            } catch (error) {
              if (error.code !== "EAGAIN" || performance.now() > deadline) throw error;
            }
          }
          expect([...answer]).toEqual([/* no payload */ 0, 0, 0, 0, /* Shutdown */ 6]);
        }, 60_000);`,
    });
    expect(await runOnOneWorker(String(dir))).toEqual({
      results: ["(pass) a", "(pass) b", " 2 pass", " 0 fail"],
      exitCode: 0,
    });
  });

  test.concurrent("an unknown kind gets the worker killed", async () => {
    using dir = tempDir("parallel-unknown-frame", {
      "a.test.js": `import {test} from "bun:test"; import {writeSync} from "fs";
        test("a", () => { writeSync(3, "hello", null, "utf16le"); });`,
      "b.test.js": `import {test} from "bun:test"; test("b", () => {});`,
    });
    expect(await runOnOneWorker(String(dir))).toEqual({
      results: [
        "✗ a.test.js (worker killed: corrupt IPC frame, something wrote to fd 3)",
        "(pass) b",
        " 1 pass",
        " 1 fail",
      ],
      exitCode: 1,
    });
  });

  test.concurrent("FileDone does not change the report of another file", async () => {
    using dir = tempDir("parallel-forged-file-done", {
      "a.test.js": `import {test} from "bun:test"; test("a", () => {});`,
      "b.test.js": `import {test} from "bun:test"; import {writeSync} from "fs";
        test("b", () => {
          // For file 0. Wherever the elapsed time is, it says two years.
          const payload = Buffer.concat([Buffer.alloc(4), Buffer.alloc(124, 1)]);
          writeSync(3, Buffer.concat([Buffer.from([payload.length, 0, 0, 0, /* FileDone */ 3]), payload]));
        });`,
    });
    expect(await runOnOneWorker(String(dir), "--reporter=junit", "--reporter-outfile=out.xml")).toEqual({
      results: ["(pass) a", "(pass) b", " 2 pass", " 0 fail"],
      exitCode: 0,
    });
    const xml = readFileSync(path.join(String(dir), "out.xml"), "utf8");
    expect(Number(/<testsuite name="a\.test\.js".* time="([^"]+)"/.exec(xml)![1])).toBeLessThan(1000);
  });
});

// About 1 MB of todo lines overflows the socketpair send buffer, so the worker sends its
// final RepeatBufs frame from its exit drain loop.
test("--parallel: worker drains a backpressured final frame under the JSC API lock", async () => {
  using dir = tempDir("parallel-drain-lock", {
    "big.test.js": `import {test} from "bun:test";
      import {socketFaultInjection as fault} from "bun:internal-for-testing";
      // Short sends on the IPC fd guarantee a backlog on the builds where JSC asserts.
      if (fault.available()) fault.set({ syscall: "send", action: "short", bytes: 65536, repeat: -1, fd: 3 });
      const pad = Buffer.alloc(340, "t").toString();
      for (let i = 0; i < 3000; i++) test.todo(pad + "-" + i);
      for (let i = 0; i < 25; i++) test("p" + i, () => {});`,
    "other.test.js": `import {test,expect} from "bun:test"; test("b1",()=>expect(1).toBe(1));`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toContain("PARALLEL");
  // The last todo line is streamed live and printed again in the repeat section built from the frame.
  expect(stderr).toContain("3000 tests todo:");
  expect(stderr.split("-2999").length - 1).toBe(2);
  expect(stderr).toContain("3000 todo");
  expect(stderr).toContain("26 pass");
  expect(stderr).toContain("0 fail");
  expect(exitCode).toBe(0);
});

test("--parallel --randomize without --seed is reproducible via the printed seed", async () => {
  const mk = (tag: string) =>
    `import {test,expect} from "bun:test";\n` +
    "abcdefgh"
      .split("")
      .map(n => `test("${n}",()=>{console.error("ORDER:${tag}:${n}");expect(1).toBe(1);});`)
      .join("\n");
  using dir = tempDir("parallel-randomize-seed", { "a.test.ts": mk("a"), "b.test.ts": mk("b") });

  const run = async (extra: string[]) => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--parallel=2", "--randomize", ...extra, "./a.test.ts", "./b.test.ts"],
      env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0" },
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toContain("PARALLEL");
    expect(stderr).toContain("16 pass");
    expect(exitCode).toBe(0);
    const order = (tag: string) => [...stderr.matchAll(new RegExp(`ORDER:${tag}:(\\w)`, "g"))].map(m => m[1]).join("");
    const seed = stderr.match(/--seed=(\d+)/)?.[1];
    return { stderr, a: order("a"), b: order("b"), seed };
  };

  const first = await run([]);
  expect(first.seed).toBeDefined();
  expect(first.a.length).toBe(8);
  expect(first.b.length).toBe(8);

  const second = await run([`--seed=${first.seed}`]);
  // Within-file ordering must match exactly when the printed seed is replayed.
  expect({ a: second.a, b: second.b }).toEqual({ a: first.a, b: first.b });
});

test("--parallel forwards --experimental-http2-fetch to workers", async () => {
  // The worker's Bun.argv/execArgv are rewritten to look like `bun <file>`, so
  // assert the *effect*: an h2-only server (allowHTTP1:false) replies 200 only
  // when ALPN offered h2; without the flag the worker would see 403 "Missing
  // ALPN Protocol".
  const fixture = `import {test,expect} from "bun:test";
    import {createSecureServer} from "node:http2";
    import {once} from "node:events";
    test("h2", async () => {
      const {key, cert} = JSON.parse(process.env.H2_TLS);
      const s = createSecureServer({key, cert, allowHTTP1:false}, (q,r)=>r.end(q.httpVersion));
      s.listen(0); await once(s,"listening");
      try {
        const r = await fetch("https://localhost:"+s.address().port, {tls:{rejectUnauthorized:false}});
        expect(r.status).toBe(200);
        expect(await r.text()).toBe("2.0");
      } finally { s.close(); }
    });`;
  using dir = tempDir("parallel-h2-flag", { "a.test.js": fixture, "b.test.js": fixture });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", "--experimental-http2-fetch"],
    env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0", H2_TLS: JSON.stringify(tls) },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toContain("PARALLEL");
  expect(stderr).toContain("2 pass");
  expect(stderr).toContain("0 fail");
  expect(exitCode).toBe(0);
});

test("--parallel forwards --use-openssl-ca to workers", async () => {
  const fixture = `import {test,expect} from "bun:test";
    import {getCACertificates, rootCertificates} from "node:tls";
    test("no bundled roots", () => expect(getCACertificates("default")).not.toContain(rootCertificates[0]));`;
  // The workers' environment has what .env sets, which the flag wins over.
  using dir = tempDir("parallel-use-openssl-ca", {
    "a.test.js": fixture,
    "b.test.js": fixture,
    ".env": "NODE_USE_SYSTEM_CA=1\n",
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", "--use-openssl-ca"],
    env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0", NODE_USE_SYSTEM_CA: undefined },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toContain("PARALLEL");
  expect(stderr).toContain("2 pass");
  expect(stderr).toContain("0 fail");
  expect(exitCode).toBe(0);
});

// Reads /proc.
test.skipIf(!isLinux)("--parallel forwards flags of the transpiler and runtime to workers, in order", async () => {
  using dir = tempDir("parallel-worker-argv", {
    "a.test.js": `import {test} from "bun:test"; import {readFileSync} from "fs";
      test("a", () => process.stdout.write(readFileSync("/proc/self/cmdline", "utf8").replaceAll("\\0", " ") + "\\n"));`,
    "b.test.js": `import {test} from "bun:test"; test("b", () => {});`,
    "other.json": "{}",
  });
  const flagsWithValues = [
    ["--define", "A=1"],
    ["--loader", ".a:text"],
    ["--loader", ".b:json5"],
    ["--loader", ".c:base64"],
    ["--tsconfig-override", path.join(String(dir), "other.json")],
    ["--conditions", "c"],
    ["--drop", "debugger"],
    ["--feature", "F"],
  ].flat();
  const runtimeFlags = [
    "--insecure-http-parser",
    "--expose-internals",
    "--pending-deprecation",
    "--no-warnings",
    "--trace-warnings",
    "--zero-fill-buffers",
    "--unhandled-rejections=warn",
  ];
  const laterFlags = [
    "--no-macros",
    "--jsx-factory=h",
    "--jsx-fragment=F",
    "--jsx-import-source=p",
    "--jsx-runtime=classic",
    "--jsx-side-effects",
  ];
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", ...runtimeFlags, ...laterFlags, ...flagsWithValues],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "ignore",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toContain(` ${flagsWithValues.join(" ")} `);
  expect(stderr).toContain(` ${runtimeFlags.join(" ")} `);
  expect(stderr).toContain(` ${laterFlags.join(" ")} `);
  expect(exitCode).toBe(0);
});

test.concurrent.each([[[]], [["--parallel=2"]]])("runtime flags apply to test files: %j", async mode => {
  const fixture = `
    import { test } from "bun:test";
    import http from "node:http";
    test("t", async () => {
      console.log({ a: { b: { c: { d: {} } } } });
      await using server = Bun.serve({ port: 0, fetch: request => new Response(request.headers.get("user-agent")) });
      process.emitWarning("quiet", { code: "QUIET" });
      process.emitWarning("loud", { code: "LOUD" });
      const userAgent = await (await fetch(server.url)).text();
      const streamIter = await import("node:stream/iter").then(() => true, () => false);
      const { title, noDeprecation, throwDeprecation, traceDeprecation } = process;
      const { maxHeaderSize } = http;
      console.log("FLAGS=" + JSON.stringify({ userAgent, streamIter, title, noDeprecation, throwDeprecation, traceDeprecation, maxHeaderSize }));
    });`;
  using dir = tempDir("test-runtime-flags", { "a.test.js": fixture, "b.test.js": fixture });
  const flags = [
    "--console-depth=6",
    "--disable-warning=QUIET",
    "--experimental-stream-iter",
    "--max-http-header-size=1234",
    "--no-deprecation",
    "--redirect-warnings=warnings.txt",
    "--throw-deprecation",
    "--title=my tests",
    "--trace-deprecation",
    "--user-agent=my agent",
  ];
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", ...mode, ...flags],
    env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const out = stdout + stderr;
  const expected = {
    userAgent: "my agent",
    streamIter: true,
    title: "my tests",
    noDeprecation: true,
    throwDeprecation: true,
    traceDeprecation: true,
    maxHeaderSize: 1234,
  };
  expect(Array.from(out.matchAll(/^FLAGS=(.*)/gm), match => JSON.parse(match[1]))).toEqual([expected, expected]);
  expect(out).toContain("d: {}");
  expect(out).not.toContain("[Object ...]");
  const warnings = readFileSync(path.join(String(dir), "warnings.txt"), "utf8");
  // Not how often: on Windows, one worker's line can overwrite the other's.
  expect(warnings).toContain("loud");
  expect(warnings).not.toContain("quiet");
  expect(exitCode).toBe(0);
});

test("--parallel forwards --conditions to workers", async () => {
  using dir = tempDir("parallel-conditions", {
    "node_modules/condpkg/package.json": JSON.stringify({
      name: "condpkg",
      exports: { ".": { development: "./dev.js", default: "./prod.js" } },
    }),
    "node_modules/condpkg/dev.js": `export const variant = "dev";`,
    "node_modules/condpkg/prod.js": `export const variant = "prod";`,
    "a.test.ts": `import {test,expect} from "bun:test"; import {variant} from "condpkg"; test("a",()=>expect(variant).toBe("dev"));`,
    "b.test.ts": `import {test,expect} from "bun:test"; import {variant} from "condpkg"; test("b",()=>expect(variant).toBe("dev"));`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", "--conditions=development"],
    env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toContain("PARALLEL");
  expect(stderr).toContain("2 pass");
  expect(stderr).toContain("0 fail");
  expect(exitCode).toBe(0);
});

test("--parallel: workers get the --env-file values and skip the default .env", async () => {
  const fixture = `import {test,expect} from "bun:test"; test("env", () => { expect(process.env.BUNTEST_CUSTOM).toBe("1"); expect(process.env.BUNTEST_DOTENV).toBeUndefined(); });`;
  using dir = tempDir("parallel-env-file", {
    "a.test.js": fixture,
    "b.test.js": fixture,
    ".env": "BUNTEST_DOTENV=1\n",
    ".env.custom": "BUNTEST_CUSTOM=1\n",
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", "--env-file=.env.custom"],
    env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toContain("PARALLEL");
  expect(stderr).toContain("2 pass");
  expect(stderr).toContain("0 fail");
  expect(exitCode).toBe(0);
});

// A FIFO can be read once. The coordinator reads it and passes the values to the
// workers in their environment. A worker that opened the FIFO again would block
// in open(2), since no writer is left. That environment also carries
// BUN_OPTIONS, which a worker splices into its own argv.
for (const route of ["argv", "BUN_OPTIONS"] as const) {
  test.skipIf(isWindows)(`--parallel: the coordinator reads a FIFO --env-file once (${route})`, async () => {
    const fixture = `import {test,expect} from "bun:test"; test("env", () => { expect(process.env.BUNTEST_FIFO).toBe("1"); expect(process.env.BUNTEST_DOTENV).toBeUndefined(); });`;
    using dir = tempDir("parallel-env-file-fifo", {
      "a.test.js": fixture,
      "b.test.js": fixture,
      ".env": "BUNTEST_DOTENV=1\n",
    });
    mkfifo(path.join(String(dir), "fifo"));
    await using writer = Bun.spawn({
      cmd: ["sh", "-c", "echo BUNTEST_FIFO=1 > fifo"],
      cwd: String(dir),
      env: bunEnv,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--parallel=2", ...(route === "argv" ? ["--env-file=fifo"] : [])],
      env: {
        ...bunEnv,
        BUN_TEST_PARALLEL_SCALE_MS: "0",
        ...(route === "BUN_OPTIONS" ? { BUN_OPTIONS: "--env-file=fifo" } : {}),
      },
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toContain("PARALLEL");
    expect(stderr).toContain("2 pass");
    expect(stderr).toContain("0 fail");
    expect(exitCode).toBe(0);
    expect(await writer.exited).toBe(0);
  });
}

test("--parallel --reporter=junit emits a synthetic suite for crashed files", async () => {
  using dir = tempDir("parallel-junit-crash", {
    "ok.test.js": `import {test,expect} from "bun:test"; test("ok",()=>expect(1).toBe(1));`,
    "crash.test.js": `import {test} from "bun:test"; test("boom",()=>process.kill(process.pid, "SIGKILL"));`,
  });
  const out = String(dir) + "/out.xml";
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", "--reporter=junit", `--reporter-outfile=${out}`],
    env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(exitCode).not.toBe(0);
  const xml = await Bun.file(out).text();

  // The crashed file gets a synthetic suite so outer totals == sum of children.
  expect(xml).toContain('<testsuite name="crash.test.js"');
  expect(xml).toContain("worker process crashed before reporting results");

  const outerTests = Number(xml.match(/<testsuites[^>]*\btests="(\d+)"/)![1]);
  const outerFail = Number(xml.match(/<testsuites[^>]*\bfailures="(\d+)"/)![1]);
  const innerTests = [...xml.matchAll(/<testsuite [^>]*\btests="(\d+)"/g)].reduce((a, m) => a + Number(m[1]), 0);
  const innerFail = [...xml.matchAll(/<testsuite [^>]*\bfailures="(\d+)"/g)].reduce((a, m) => a + Number(m[1]), 0);
  expect({ innerTests, innerFail }).toEqual({ innerTests: outerTests, innerFail: outerFail });
});

test("--parallel: SIGTERM on coordinator kills workers and their grandchildren", async () => {
  const grandchild = `
    require("fs").appendFileSync(process.env.PIDS, "grandchild=" + process.pid + "\\n");
    setTimeout(() => {}, 8000);
  `;
  const fixture = `
    import { test } from "bun:test";
    import { appendFileSync } from "fs";
    test("slow", async () => {
      const child = Bun.spawn({
        cmd: [process.execPath, "grandchild.cjs"],
        env: process.env,
        stdout: "ignore",
        stderr: "ignore",
      });
      appendFileSync(process.env.PIDS, "worker=" + process.pid + "\\n");
      appendFileSync(process.env.PIDS, "spawned=" + child.pid + "\\n");
      await Bun.sleep(60000);
    });
  `;
  using dir = tempDir("parallel-deathsig", {
    "a.test.ts": fixture,
    "b.test.ts": fixture,
    "grandchild.cjs": grandchild,
  });
  const pids = String(dir) + "/pids.txt";

  const proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", "--parallel-delay=0"],
    env: { ...bunEnv, PIDS: pids },
    cwd: String(dir),
    stdout: "ignore",
    stderr: "ignore",
  });

  // Wait for both workers and both grandchildren to log their PIDs.
  const wanted = (re: RegExp, n: number) =>
    (
      Bun.file(pids)
        .text()
        .catch(() => "") as Promise<string>
    ).then(t => [...t.matchAll(re)].length >= n);
  for (let i = 0; i < 200; i++) {
    if ((await wanted(/^worker=/gm, 2)) && (await wanted(/^grandchild=/gm, 2))) break;
    await Bun.sleep(25);
  }
  const log = await Bun.file(pids).text();
  const workers = [...log.matchAll(/^worker=(\d+)/gm)].map(m => Number(m[1]));
  const grandchildren = [...log.matchAll(/^grandchild=(\d+)/gm)].map(m => Number(m[1]));
  expect(workers.length).toBeGreaterThanOrEqual(2);
  expect(grandchildren.length).toBeGreaterThanOrEqual(2);
  reservePids(...workers, ...grandchildren);

  proc.kill("SIGTERM");
  await proc.exited;

  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  // The coordinator's signal handler kills each worker's process group, so
  // workers and grandchildren should both be gone. Allow a short window for
  // signal delivery.
  let outstanding: number[] = [];
  for (let i = 0; i < 100; i++) {
    outstanding = [...workers, ...grandchildren].filter(alive);
    if (outstanding.length === 0) break;
    await Bun.sleep(25);
  }
  // Clean up survivors so a failing run doesn't leak processes.
  for (const pid of outstanding)
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  expect(outstanding).toEqual([]);
}, 15000);

const noGC = { BUN_GC_TIMER_DISABLE: "1", BUN_JSC_useGC: "0" };
test.skipIf(isWindows).each([
  ["SIGTERM", 143, "", 2, {}],
  ["SIGINT", 130, "", 2, {}],
  ["SIGINT", 130, " when no GC timer wakes it", 2, noGC],
  ["SIGINT", 130, " while it waits to scale up", 1, noGC],
] as const)("--parallel: %s on the coordinator exits with %d%s", async (signal, code, _, workers, env) => {
  const fixture = `
    import { test } from "bun:test";
    import { appendFileSync } from "fs";
    test("slow", async () => {
      appendFileSync(process.env.PIDS, "started\\n");
      await Bun.sleep(60000);
    }, 60000);
  `;
  using dir = tempDir("parallel-signal-code", {
    "a.test.ts": fixture,
    "b.test.ts": fixture,
  });
  const pids = String(dir) + "/pids.txt";

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", `--parallel-delay=${workers === 2 ? 0 : 1_000_000}`],
    env: { ...bunEnv, PIDS: pids, ...env },
    cwd: String(dir),
    stdout: "ignore",
    stderr: "pipe",
  });

  for (let i = 0; i < 400; i++) {
    const text = await Bun.file(pids)
      .text()
      .catch(() => "");
    if ([...text.matchAll(/^started$/gm)].length >= workers) break;
    await Bun.sleep(25);
  }

  proc.kill(signal);
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toContain("Interrupted");
  expect(exitCode).toBe(code);
});

test.skipIf(isWindows)(
  "--parallel: the JUnit report tells an interrupted file from one that never started",
  async () => {
    const slow = `
    import { test } from "bun:test";
    import { appendFileSync } from "fs";
    test("finished", () => {});
    test("slow", async () => {
      appendFileSync(process.env.PIDS, "started\\n");
      await Bun.sleep(60000);
    });
  `;
    using dir = tempDir("parallel-signal-junit", {
      "a.test.ts": slow,
      "b.test.ts": slow,
      "c.test.ts": slow,
      "d.test.ts": slow,
    });
    const pids = String(dir) + "/pids.txt";

    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--parallel=2", "--parallel-delay=0", "--reporter=junit", "--reporter-outfile=out.xml"],
      env: { ...bunEnv, PIDS: pids },
      cwd: String(dir),
      stdout: "ignore",
      stderr: "ignore",
    });
    while (
      [
        ...(
          await Bun.file(pids)
            .text()
            .catch(() => "")
        ).matchAll(/^started$/gm),
      ].length < 2
    )
      await Bun.sleep(5);
    proc.kill("SIGTERM");
    await proc.exited;

    const xml = await Bun.file(String(dir) + "/out.xml").text();
    const cases = [...xml.matchAll(/<testcase name="([^"]+)"/g)].map(match => match[1]).sort();
    expect(cases).toEqual(["(aborted)", "(aborted)", "(interrupted)", "(interrupted)", "finished", "finished"]);
    expect(xml).toContain(`<testsuites name="bun test" tests="6" assertions="0" failures="4"`);
  },
);

test.skipIf(isWindows)(
  "--parallel: a worker that dies mid-file takes the processes its test spawned with it",
  async () => {
    // The grandchild is orphaned when the worker dies, so a zombie could still
    // answer kill(pid, 0). It records its own termination instead. A shell
    // keeps its startup out of the timing; the trap is armed before the pid
    // is logged. It blocks in `wait`, which a trapped signal interrupts: a
    // foreground `sleep` would put the trap off until it ends.
    const grandchild = `trap 'echo terminated=$$ >> "$PIDS"; exit 0' TERM; sleep 60 & echo grandchild=$$ >> "$PIDS"; wait`;
    const crasher = (how: string) => `
    import { test } from "bun:test";
    test("spawn then die", async () => {
      const child = Bun.spawn({
        cmd: ["sh", "-c", ${JSON.stringify(grandchild)}],
        env: process.env,
        stdout: "ignore",
        stderr: "ignore",
      });
      child.unref();
      // Wait until the grandchild has logged its pid.
      while (!(await Bun.file(process.env.PIDS).text().catch(() => "")).includes("grandchild=" + child.pid + "\\n")) {
        await Bun.sleep(10);
      }
      ${how};
    });
  `;
    using dir = tempDir("parallel-crash-grandchildren", {
      "a.test.ts": crasher(`process.kill(process.pid, "SIGKILL")`),
      "b.test.ts": crasher(`process.exit(0)`),
      "c.test.ts": `import { test } from "bun:test"; test("ok", () => {});`,
    });
    const pids = String(dir) + "/pids.txt";
    // The ASAN lanes run every test with no-orphans on. That makes the kernel
    // SIGKILL the grandchild when the worker dies, before the coordinator's
    // SIGTERM (the path under test) can reach it.
    const env: Record<string, string | undefined> = { ...bunEnv, PIDS: pids };
    delete env.BUN_FEATURE_FLAG_NO_ORPHANS;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--parallel=2", "--parallel-delay=0"],
      env,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

    const read = async (re: RegExp) => [...(await Bun.file(pids).text()).matchAll(re)].map(m => Number(m[1]));
    const grandchildren = await read(/^grandchild=(\d+)$/gm);
    let terminated: number[] = [];
    try {
      // The coordinator signals the group when it reaps the worker. The
      // grandchildren need a moment to handle SIGTERM and log it.
      for (let i = 0; i < 120; i++) {
        terminated = await read(/^terminated=(\d+)$/gm);
        if (terminated.length >= grandchildren.length) break;
        await Bun.sleep(25);
      }
    } finally {
      // Clean up survivors so a failing run does not leak processes.
      for (const pid of grandchildren)
        try {
          process.kill(pid, "SIGKILL");
        } catch {}
    }

    expect(stderr).toContain("worker crashed");
    expect(stderr).toContain(" 2 fail");
    expect(grandchildren).toHaveLength(2);
    expect(terminated.sort()).toEqual(grandchildren.sort());
    expect(exitCode).toBe(1);
  },
);

test("--parallel --no-isolate: a worker keeps one global and module registry across its files", async () => {
  const files: Record<string, string> = {
    "shared.ts": `export let count = 0; export const bump = () => ++count;`,
  };
  for (const f of ["a", "b", "c"]) {
    files[`${f}.test.ts`] =
      `import {test,expect} from "bun:test"; import {bump} from "./shared"; test("${f}", () => { console.log("COUNT " + bump() + " G " + ((globalThis as any).__g ??= "${f}")); });`;
  }
  using dir = tempDir("parallel-no-isolate", files);
  const run = async (...extra: string[]) => {
    await using proc = Bun.spawn({
      // Huge scale-up delay: one worker runs all three files, so sharing (or not) is observable.
      cmd: [bunExe(), "test", "--parallel=2", "--parallel-delay=1000000", ...extra],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const m = [...(stdout + stderr).matchAll(/COUNT (\d+) G (\w)/g)];
    return { counts: m.map(x => x[1]), globals: new Set(m.map(x => x[2])).size, stdout, stderr, exitCode };
  };

  // Dispatch order across chunks isn't the point here; module state and globalThis are.
  const isolated = await run();
  expect(isolated.stdout).toContain("PARALLEL");
  expect(isolated.counts).toEqual(["1", "1", "1"]);
  expect(isolated.globals).toBe(3);
  expect(isolated.stderr).toContain("3 pass");
  expect(isolated.stderr).not.toContain("error:");
  expect(isolated.exitCode).toBe(0);

  const shared = await run("--no-isolate");
  expect(shared.stdout).toContain("PARALLEL");
  expect(shared.counts).toEqual(["1", "2", "3"]);
  expect(shared.globals).toBe(1);
  expect(shared.stderr).toContain("3 pass");
  expect(shared.stderr).not.toContain("error:");
  expect(shared.exitCode).toBe(0);
});
