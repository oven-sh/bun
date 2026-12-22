// Kept separate from parallel.test.ts: that file has several tests that
// routinely exceed the 5s default timeout under ASAN debug (each test
// spawns a coordinator + multiple workers), and file-level pass/fail is
// what the surrounding tooling checks. This test must be evaluated in
// isolation from those unrelated timing-sensitive cases.

import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, libcPathForDlopen, tempDir } from "harness";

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

// Sandboxes for tools may deny send() on every socket.
// The command to shut down is the one frame of 5 bytes that is not sent on a worker's descriptor, 3.
test.skipIf(!isLinux).each([
  {
    who: "the workers",
    args: [],
    denied: `[answer, 0, 0, notPermitted]`,
    printed: ["test worker could not write to the process that started it", "2 fail"],
  },
  {
    who: "the process that started the workers",
    // One worker runs both files: each worker that can't be told to shut down is an error.
    args: ["--parallel-delay=600000"],
    denied: `[load, 0, 0, 16], [jumpIfEqual, 3, 0, 3], [load, 0, 0, 32], [jumpIfEqual, 0, 1, 5], [answer, 0, 0, notPermitted]`,
    printed: ["could not write to a test worker", "2 pass", "1 error"],
  },
])(
  "--parallel ends with an error when $who may not write to a socket",
  async ({ args, denied, printed }) => {
    using dir = tempDir("parallel-send-denied", {
      "a.test.js": `import {test,expect} from "bun:test"; test("a",()=>expect(1).toBe(1));`,
      "b.test.js": `import {test,expect} from "bun:test"; test("b",()=>expect(1).toBe(1));`,
      "deny-send.ts": `
import { dlopen, FFIType, ptr } from "bun:ffi";
const libc = dlopen(${JSON.stringify(isLinux ? libcPathForDlopen() : "")}, {
  prctl: { args: [FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64], returns: FFIType.i32 },
  execv: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
});
const load = 0x20, jumpIfEqual = 0x15, answer = 0x06;
const allow = 0x7fff0000, notPermitted = 0x00050000 | 1;
const denied = [${denied}];
const instructions = [
  [load, 0, 0, 0], [jumpIfEqual, 0, denied.length, process.arch === "arm64" ? 206 : 44],
  ...denied, [answer, 0, 0, allow],
];
const filter = new Uint8Array(instructions.length * 8);
const view = new DataView(filter.buffer);
instructions.forEach(([code, ifTrue, ifFalse, operand], i) => {
  view.setUint16(i * 8, code, true);
  view.setUint8(i * 8 + 2, ifTrue);
  view.setUint8(i * 8 + 3, ifFalse);
  view.setUint32(i * 8 + 4, operand, true);
});
const filterProgram = new BigUint64Array([BigInt(instructions.length), BigInt(ptr(filter))]);
const strings = process.argv.slice(2).map(argument => Buffer.from(argument + "\\0"));
const argv = new BigUint64Array([...strings.map(string => BigInt(ptr(string))), 0n]);
const setNoNewPrivileges = 38, setSeccomp = 22, filterMode = 2;
if (libc.symbols.prctl(setNoNewPrivileges, 1, 0, 0, 0)) throw new Error("PR_SET_NO_NEW_PRIVS was refused");
if (libc.symbols.prctl(setSeccomp, filterMode, ptr(filterProgram), 0, 0)) throw new Error("the filter was refused");
libc.symbols.execv(ptr(strings[0]), ptr(argv));
throw new Error("execv failed");
`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "deny-send.ts", bunExe(), "test", "--parallel=2", ...args],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
      timeout: 45_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    for (const line of printed) expect(stderr).toContain(line);
    expect({ stdout, stderr, exitCode, signalCode: proc.signalCode }).toEqual({
      stdout: expect.stringContaining("bun test"),
      stderr: expect.stringContaining("EPERM"),
      exitCode: 1,
      signalCode: null,
    });
  },
  60_000,
);
