// Kept separate from parallel.test.ts: that file has several tests that
// routinely exceed the 5s default timeout under ASAN debug (each test
// spawns a coordinator + multiple workers), and file-level pass/fail is
// what the surrounding tooling checks. This test must be evaluated in
// isolation from those unrelated timing-sensitive cases.

import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, libcPathForDlopen, tempDir, tempDirWithFiles } from "harness";
import { join } from "path";

// The BUN_TEST_WORKER_EXIT_BEFORE_READY hook is compiled only into
// debug/ASAN builds so a stray env var can't disable --parallel in release.
const hasHook = isDebug || isASAN;

function makeDir(prefix: string) {
  return tempDir(prefix, {
    "a.test.js": `import {test,expect} from "bun:test"; test("a",()=>expect(1).toBe(1));`,
    "b.test.js": `import {test,expect} from "bun:test"; test("b",()=>expect(1).toBe(1));`,
  });
}

async function runParallel(dir: string, mode: string, hook = "BUN_TEST_WORKER_EXIT_BEFORE_READY", ...args: string[]) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", ...args],
    env: { ...bunEnv, [hook]: mode },
    cwd: dir,
    stderr: "pipe",
    stdout: "pipe",
  });
  // Generous race window: under ASAN each worker exec+init can take
  // several seconds, and up to 4 spawn before the cap halts the run.
  // The bug this guards against is an *infinite* respawn loop, so the
  // exact bound isn't important — only that the run terminates.
  const result = await Promise.race([
    Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]),
    Bun.sleep(45_000).then(() => "TIMEOUT" as const),
  ]);
  if (result === "TIMEOUT") proc.kill("SIGKILL");
  expect(result).not.toBe("TIMEOUT");
  return result as [string, string, number];
}

test.skipIf(!hasHook)(
  "--parallel terminates when a worker exits before sending .ready",
  async () => {
    // A worker that spawns OK but dies during init (before the IPC handshake)
    // has `inflight == None`, so the mid-file crash handling in reap_worker
    // never applied and the coordinator would respawn the slot forever with
    // no output (issue #40782). The run must terminate with a non-zero exit
    // after a bounded number of attempts.
    using dir = makeDir("parallel-pre-ready-exit");
    const [, stderr, exitCode] = await runParallel(String(dir), "1");
    // Assert only on coordinator-generated output: the reap waits for ipc.done
    // but not for the end of stderr, so the worker's own stderr line can race the reap and
    // be dropped before it's captured. The coordinator prints "exited during
    // startup" synchronously inside reap_worker, once per pre-ready reap — a
    // reliable spawn counter.
    expect(stderr).toContain("exited during startup");
    // Both queued files were accounted for (marked failed, not silently dropped).
    expect(stderr).toContain("a.test.js");
    expect(stderr).toContain("b.test.js");
    // Respawns are capped per slot at MAX_STARTUP_FAILURES=2; with K=2 the
    // worst case is 4 spawns. Slot 0 alone guarantees >=2: its first reap has
    // startup_failures=1 < 2 and undispatched files remain (no worker reaches
    // .ready, so no range is ever consumed), so it respawns once before
    // hitting the cap. Slot 1 may additionally spawn if maybe_scale_up ticks
    // in the window between slot 0's process exit and its reap.
    const spawns = (stderr.match(/exited during startup/g) ?? []).length;
    expect(spawns).toBeGreaterThanOrEqual(2);
    expect(spawns).toBeLessThanOrEqual(4);
    expect(exitCode).not.toBe(0);
  },
  60_000,
);

// Installs a seccomp filter that makes sendto(2) fail with EPERM, then runs the command. That is what systemd's
// SystemCallFilter=~sendto and some sandboxes do to a process tree, and send(2) is sendto(2) to the kernel.
const denySendto = `import { dlopen, FFIType, ptr } from "bun:ffi";
const libc = dlopen(${JSON.stringify(isLinux ? libcPathForDlopen() : "")}, {
  prctl: { args: [FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64], returns: FFIType.i32 },
  execv: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
});
const sendto = process.arch === "arm64" ? 206 : 44, EPERM = 1;
// struct sock_filter { u16 code; u8 jt; u8 jf; u32 k; }
const filter = new Uint32Array([
  0x20, 0, // load the syscall number
  0x15 | (1 << 24), sendto, // sendto? If not, skip one.
  0x06, 0x00050000 | EPERM, // fail
  0x06, 0x7fff0000, // allow
]);
const program = new BigUint64Array([BigInt(filter.length / 2), BigInt(ptr(filter))]);
const PR_SET_NO_NEW_PRIVS = 38, PR_SET_SECCOMP = 22, SECCOMP_MODE_FILTER = 2;
if (libc.symbols.prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) || libc.symbols.prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, ptr(program), 0, 0)) {
  process.exit(77);
}
const command = process.argv.slice(2).map(argument => Buffer.from(argument + "\\0"));
const argv = new BigUint64Array([...command.map(argument => BigInt(ptr(argument))), 0n]);
libc.symbols.execv(ptr(command[0]), ptr(argv));
process.exit(127);
`;

// Decided before the test runs, so a host that cannot install the filter reports a skip and not a pass.
const denySendtoPath = isLinux
  ? join(tempDirWithFiles("parallel-deny-sendto", { "deny-sendto.ts": denySendto }), "deny-sendto.ts")
  : "";
const canFilter =
  isLinux &&
  (process.arch === "x64" || process.arch === "arm64") &&
  Bun.spawnSync({ cmd: [bunExe(), denySendtoPath, bunExe(), "--version"], env: bunEnv }).exitCode === 0;

test.skipIf(!canFilter)(
  "--parallel fails the run when a sandbox denies the writes to the IPC channel",
  async () => {
    // Each worker used to send its first frame again and again, at a full core, and the run never ended (issue #49828).
    using dir = makeDir("parallel-send-denied");
    await using proc = Bun.spawn({
      cmd: [bunExe(), denySendtoPath, bunExe(), "test", "--parallel=2"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
      stdout: "ignore",
      timeout: 30_000,
      killSignal: "SIGKILL",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("EPERM: Operation not permitted: test worker could not write to its IPC channel (send)");
    expect(stderr).toContain("test worker 1 could not write to its IPC channel during startup (exit code 74)");
    expect(stderr).toContain("run the tests without --parallel");
    expect(stderr).toContain("a.test.js");
    expect(stderr).toContain("b.test.js");
    // The next process of the slot could not write either.
    expect(stderr).not.toContain("retrying");
    expect(stderr).not.toContain("exited during startup");
    expect(exitCode).toBe(1);
  },
  60_000,
);

test.skipIf(!hasHook)(
  "--parallel aborts the whole run when a worker crashes before sending .ready",
  async () => {
    // A fatal signal during init is a Bun bug just like one mid-file: the
    // coordinator must print the crash banner, sweep the queued files, and
    // end the run instead of retrying the slot.
    using dir = makeDir("parallel-pre-ready-crash");
    const [, stderr, exitCode] = await runParallel(String(dir), "abort");
    expect(stderr).toContain("crashed with");
    expect(stderr).toContain("during startup");
    // Queued files are swept, not silently dropped, and not retried.
    expect(stderr).toContain("aborted: worker panicked during startup");
    expect(stderr).toContain("a.test.js");
    expect(stderr).toContain("b.test.js");
    expect(stderr).not.toContain("retrying");
    expect(exitCode).not.toBe(0);
  },
  60_000,
);

test.skipIf(!hasHook)(
  "--parallel fails the run when a worker crashes after its last file",
  async () => {
    using dir = makeDir("parallel-crash-on-exit");
    // One worker runs both files. A crash stops the run, so a second worker's file could be aborted before it's done.
    const oneWorker = "--parallel-delay=600000";
    const [, stderr, exitCode] = await runParallel(String(dir), "1", "BUN_TEST_WORKER_ABORT_AFTER_SHUTDOWN", oneWorker);
    expect(stderr).toContain("crashed with");
    expect(stderr).toContain("while it was not running a test file");
    // The files had passed, and are not blamed.
    expect(stderr).toContain(" 2 pass\n 0 fail\n 1 error\n");
    expect(exitCode).not.toBe(0);
  },
  60_000,
);
