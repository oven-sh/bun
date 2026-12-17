import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { dependsOnLoad } from "../../../../scripts/ci-retries";
import { locksEnvironment } from "../../../aot/hardened";

const fixture = join(import.meta.dir, "admission-fixture.js");
const fromSource = [bunExe(), "--useJSThreads", fixture];
const isSlow = isASAN || isDebug;
const timeout = 60_000;

type Options = { command?: string[]; cores?: number; ulimit?: string; env?: Record<string, string> };

// One at a time, since they keep cores busy.
async function measure(args: unknown[], { command = fromSource, cores = 2, ulimit, env }: Options = {}) {
  await using proc = Bun.spawn({
    cmd: [...(ulimit ? ["sh", "-c", `ulimit ${ulimit} && exec "$@"`, "sh"] : []), ...command, ...args.map(String)],
    env: { ...bunEnv, WTF_numberOfProcessorCores: `${cores}`, BUN_JSC_jsThreadsKeptApart: "512", ...env },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: expect.stringMatching(/^[\d.]+\n$/),
    stderr: "",
    exitCode: 0,
  });
  if (process.env.SHOW) console.log("=", stdout.trim(), args.join(" | "), ulimit ?? "");
  return Number(stdout);
}

function below(name: string, limit: number, args: unknown[], options?: Options) {
  test(name, async () => expect(await measure(args, options), dependsOnLoad).toBeLessThan(limit), timeout);
}

function reaches(name: string, goal: number, args: unknown[], options?: Options) {
  test(name, async () => expect(await measure(args, options)).toBeGreaterThanOrEqual(goal), timeout);
}

const few = 16;
const neverApart = { env: { BUN_JSC_jsThreadsKeptApart: "0" } };
const crowded = { env: { BUN_JSC_jsThreadsKeptApart: "16" } };

describe("few run at once", () => {
  for (const [count, job] of [
    [1000, "take 50 ms"],
    [10_000, "take a second"],
    [400, "take a second"],
    [1000, "allocate nothing"],
    [1000, "differ in length"],
    [1000, "make a long native call"],
    [400, "fork and join"],
    [4000, "are mostly trivial"],
    [2000, "go on in successors"],
    [2000, "await a child first"],
    [1000, "read a file first"],
    [400, "read a file first"],
  ])
    below(`of ${count} jobs that ${job}`, few, ["batch", job, count]);
  for (const job of ["take 150 ms", "make a long native call", "sleep briefly first", "sleep first"])
    below(`of jobs that ${job}, beside fork and join`, few, ["batch", job, 3000, "fork and join"]);
  below("up to the end of a batch", few, ["whole batch"]);
  below("of jobs that keep coming", 2 * few, ["stream"]);
  below("after a crowd of waiters has ended", few, ["batch behind waiters"], crowded);
  below("and short jobs pass the others", 2 * few, ["short jobs behind long ones"]);
  for (const way of ["joins", "awaits", "waits before it forks", "is deep"])
    below(`in a recursion that ${way}`, 10_000, ["recursion", way]);
});

describe("600 Threads all start", () => {
  for (const [member, load, parent] of [
    ["end", "successors", "main"],
    ["end", "successors", "a busy Thread"],
    ["end", "asyncJoin()", "main"],
    ["end", "a recursion", "main"],
    ["sleep", "fork and join", "main"],
    ["await a grandchild", "fork and join", "main"],
    ["wait for each other", "successors", "main"],
    ["follow endless ones", "fork and join", "main"],
    ["follow a recursion", "fork and join", "main"],
    ["are endless", "successors", "main"],
  ])
    reaches(`which ${member}, beside ${load}, made by ${parent}`, 600, ["crowd", member, load, parent], crowded);
  describe.skipIf(isWindows)("with no file descriptor left", () => {
    for (const load of ["successors", "fork and join"])
      reaches(`beside ${load}`, 600, ["crowd", "end", load, "main", "limit"], { ...crowded, ulimit: "-n 200" });
  });
  reaches("which never stop reading files", 600, ["endless readers"], crowded);
  reaches("with a limit on stacks", 600, ["crowd", "end", "successors", "main"], {
    env: { BUN_JSC_jsThreadStacksUnderLimit: "700" },
  });
});

describe("a loop leaves few Threads unstarted", () => {
  for (const way of ["end", "sleep", "fork", "stay behind a successor"])
    below(`which ${way}`, 500, ["losers", way], neverApart);
  reaches("when Promise.race() limits their number", 600, ["Promise.race() as a limit"], crowded);
  below("with a limit on stacks", 100, ["losers", "end"], { env: { BUN_JSC_jsThreadStacksUnderLimit: "100" } });
});

describe("Threads that spin go on", () => {
  reaches("at a barrier of 150", 150, ["spin barrier", 150, 0], crowded);
  reaches("at a barrier of 24 that hold memory", 24, ["spin barrier", 24, 2 << 20]);
  for (const index of [100, 199])
    reaches(`after Thread ${index} of 200`, 200, ["spinners wait for a queued Thread", index], crowded);
  reaches("after their children", 200, ["jobs spin for a child"], crowded);
  describe.skipIf(isWindows)("with no file descriptor left", () => {
    reaches("after a new Thread", 1, ["spinner without descriptors"], { ulimit: "-n 200" });
  });
});

describe("a backlog", () => {
  for (const [load, job] of [
    ["successors", "are short"],
    ["fork and join", "take 150 ms"],
    ["fork and join", "sleep briefly first"],
  ])
    reaches(`of jobs that ${job} does not stop ${load}`, 25, ["foreground", load, job]);
  reaches("does not hold up an unrelated Thread", 30, ["unrelated Thread beside a backlog"], { cores: 4 });
  below("does not slow down nested asyncJoin()", isSlow ? 10 : 0.5, ["nested asyncJoin() in a backlog"]);
  below("does not slow down parked services", isSlow ? 20 : 1.5, ["services beside a backlog"]);
  below("does not wait longer with each burst", 800, ["repeated bursts"], crowded);
  reaches("of sleepers does not starve a stream", 1200, ["stream behind sleepers and spinners"]);
  below("loses no job for want of a stack", 1, ["jobs that are refused a stack"], {
    cores: 4,
    env: { BUN_JSC_jsThreadStacksBeforeFailure: "8" },
  });
});

// Only there can a Thread tell its VM.
describe.if(isLinux)("Threads are spread over VMs", () => {
  for (const parent of ["main", "a starved Thread"])
    below(`in a pool that ${parent} makes`, 10, ["pool from a starved queue", parent], { cores: 4 });
  reaches("after a brief lack of descriptors", 3, ["Threads after a brief lack of descriptors"], {
    cores: 4,
    ulimit: "-n 200",
  });
});

describe.skipIf(locksEnvironment)("bun compile, Threads move", () => {
  const dir = tempDir("threads-admission", {});
  const options = {
    command: [join(String(dir), isWindows ? "program.exe" : "program")],
    env: { BUN_JSC_useJSThreadMigration: "1" },
  };

  beforeAll(async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "compile", fixture, "--outfile", options.command[0]],
      env: bunEnv,
      stdout: "ignore",
      stderr: "pipe",
    });
    expect({ stderr: await proc.stderr.text(), exitCode: await proc.exited }).toMatchObject({ exitCode: 0 });
  }, 300_000);
  afterAll(() => dir[Symbol.dispose]());

  below("few jobs run at once", few, ["batch", "take 150 ms", 1000], options);
  reaches("waiters all start", 600, ["crowd", "wait for each other", "successors", "main"], options);
  below("a loop leaves few Threads unstarted", 500, ["losers", "stay behind a successor"], options);
});
