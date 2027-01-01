// Schedules that an idle machine with several cores almost never picks.
import { afterAll, beforeAll, expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { constants, setPriority } from "node:os";
import { join, resolve } from "node:path";
import { allowCores, allowedCores, hasAffinity } from "./affinity";

export type Schedule = { env?: NodeJS.Dict<string>; isOnOneCore?: boolean };

export const badSchedules: Record<string, Schedule> = {
  // Threads switch between any two polls, and share the caches of one VM.
  "preempted": {
    env: {
      BUN_JSC_jsThreadCarriers: "1",
      BUN_JSC_jsThreadSpareCarriers: "0",
      BUN_JSC_jsThreadTimeSlice: "50",
      // A prime. With a multiple of the number of Threads, the same one gets every whole time slice and the others starve.
      BUN_JSC_jsThreadsPreemptAtPolls: "31",
    },
  },
  "collecting": {
    env: {
      BUN_JSC_collectContinuously: "1",
      BUN_JSC_verifyGC: "1",
      // Without this, verifyGC turns off the marker of compiled programs.
      BUN_JSC_verifySoloMarking: "1",
      BUN_JSC_scribbleFreeCells: "1",
    },
  },
  // The kernel stops a thread between any two instructions, and the others run for milliseconds meanwhile. For that each needs a carrier.
  ...(hasAffinity && { "on one core": { env: { BUN_JSC_jsThreadCarriers: "8" }, isOnOneCore: true } }),
};

/** Threads that take turns by spinning need a time slice for each turn on one core. The shortest of Windows is 31 ms. */
export const hasLongTimeSlices = isWindows;

// Windows Server gives 187 ms, except to the idle class. A thread that wakes up waits that long for each busy one on its core.
export function shortenTimeSlices(pid: number) {
  try {
    setPriority(pid, constants.priority.PRIORITY_LOW);
  } catch {
    // It has ended already. schedules.test.ts measures the slices.
  }
}

// The child of a concurrent test that has timed out would spin on behind the run.
const children: Bun.Subprocess[] = [];
afterAll(() => children.forEach(child => child.kill("SIGKILL")));

const cores = allowedCores();
const freeCores = [...cores];
const waitingForCore: ((core: number) => void)[] = [];

// With assertions, validateDoesGC would keep the FTL from moving loads.
const jitOn = ["BUN_JSC_useJSThreadsJIT=1", "BUN_JSC_validateDoesGC=0"];
// A tenth of the usual ones, because races are short.
const lowThresholds = [
  "BUN_JSC_thresholdForJITAfterWarmUp=50",
  "BUN_JSC_thresholdForJITSoon=10",
  "BUN_JSC_thresholdForOptimizeAfterWarmUp=100",
  "BUN_JSC_thresholdForOptimizeAfterLongWarmUp=100",
  "BUN_JSC_thresholdForOptimizeSoon=100",
  "BUN_JSC_thresholdForFTLOptimizeAfterWarmUp=6400",
  "BUN_JSC_thresholdForFTLOptimizeSoon=100",
];
const jitOff = "BUN_JSC_useJSThreadsJIT=0";

/** Runs no more children at a time than there are cores. As in a shell, `cmd` can begin with `BUN_JSC_name=value`. */
export async function run(cmd: string[], schedule: Schedule = {}, moreEnv: NodeJS.Dict<string> = {}) {
  const { env, isOnOneCore } = schedule;
  while (cmd[0].startsWith("BUN_JSC_")) {
    const [name, value] = cmd[0].split("=");
    moreEnv = { [name]: value, ...moreEnv };
    cmd = cmd.slice(1);
  }
  using dir = tempDir("threads-schedule", {});
  const core = freeCores.pop() ?? (await new Promise<number>(resolve => waitingForCore.push(resolve)));
  function spawn() {
    if (isOnOneCore) allowCores([core]);
    try {
      return Bun.spawn({ cmd, cwd: String(dir), env: { ...bunEnv, ...env, ...moreEnv }, stderr: "pipe" });
    } finally {
      if (isOnOneCore) allowCores(cores);
    }
  }
  try {
    await using proc = spawn();
    children.push(proc);
    if (isWindows && Object.values(badSchedules).includes(schedule)) shortenTimeSlices(proc.pid);
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  } finally {
    if (waitingForCore.length) waitingForCore.shift()!(core);
    else freeCores.push(core);
  }
}

/** Compiles the first file with and without the sharing analysis, and runs each executable on all cores and on one. */
export async function expectCompiledRaceToPrint(files: Record<string, string>, stdout: string) {
  using dir = tempDir("threads-compiled-race", files);
  const main = join(String(dir), Object.keys(files)[0]);
  for (const flags of [[], ["--aot-testing=ShareEverything"]]) {
    const executable = join(String(dir), `program${flags.length}.exe`);
    expect(await run([bunExe(), "compile", ...flags, main, "--outfile", executable])).toMatchObject({ exitCode: 0 });
    const [onAll, onOne] = await Promise.all([run([executable]), run([executable], badSchedules["on one core"])]);
    const expected = { stdout, stderr: "", exitCode: 0 };
    expect({ flags, onAll, onOne }).toEqual({ flags, onAll: expected, onOne: expected });
  }
}

export function runInterpreted(...args: string[]) {
  return run([jitOff, bunExe(), "--useJSThreads", ...args]);
}

// Each of the following gives the command that runs a fixture in the tests of the current `describe()`.

/** With the JIT, except on the lanes for which scripts/runner.node.ts turns it off. */
export function fromSource(fixture: string) {
  return () => [bunExe(), "--useJSThreads", resolve(import.meta.dir, fixture)];
}

/** On every lane. Only `run()` understands the command. */
export function interpreted(fixture: string) {
  return () => [jitOff, ...fromSource(fixture)()];
}

/** On every lane. Only `run()` understands the command. */
export function withJIT(fixture: string, thresholds = lowThresholds) {
  return () => [...jitOn, ...thresholds, ...fromSource(fixture)()];
}

/** The lanes that turn the JIT off have no assertions, so a build that has them runs the interpreter too. */
export const waysFromSource = isASAN || isDebug ? [fromSource, interpreted] : [fromSource];

export function compiled(fixture: string | { source: string }, ...flags: string[]) {
  let dir: ReturnType<typeof tempDir>;
  const executable = () => join(String(dir), isWindows ? "program.exe" : "program");
  beforeAll(async () => {
    const isFile = typeof fixture === "string";
    dir = tempDir("threads-compiled", isFile ? {} : { "index.js": fixture.source });
    const entry = isFile ? resolve(import.meta.dir, fixture) : join(String(dir), "index.js");
    const cmd = [bunExe(), "compile", ...flags, entry, "--outfile", executable()];
    expect(await run(cmd)).toMatchObject({ exitCode: 0 });
  }, 120_000);
  afterAll(() => dir[Symbol.dispose]());
  return () => [executable()];
}
