import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

async function run(cmd: string[], env: Record<string, string> = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

let dir: ReturnType<typeof tempDir>;
let executable: string;
let analyzedExecutable: string;
beforeAll(async () => {
  dir = tempDir("threads-compiled-local-collection", {});
  const fixture = join(import.meta.dir, "compiled-local-collection-fixture.js");
  [executable, analyzedExecutable] = await Promise.all(
    ["PublishCells", "PublishCellsWithAnalysis"].map(async name => {
      const path = join(String(dir), isWindows ? `${name}.exe` : name);
      const command = [bunExe(), "compile", `--aot-testing=${name}`, fixture, "--outfile", path];
      expect(await run(command)).toMatchObject({ exitCode: 0 });
      return path;
    }),
  );
}, 120_000);
afterAll(() => dir[Symbol.dispose]());

async function logOfLocalCollections(name: string, program = executable, env = {}) {
  const { stdout, stderr, exitCode } = await run([program, name], {
    BUN_JSC_useUnsoundLocalCollection: "1",
    BUN_JSC_localNurserySize: "131072",
    BUN_JSC_logLocalCollection: "1",
    BUN_JSC_scribbleFreeCells: "1",
    BUN_JSC_jsThreadCarriers: "3",
    BUN_JSC_contendedWritesToStripeMap: "1",
    ...env,
  });
  const errors = stderr.replace(/^\[Local .*\r?\n/gm, "");
  expect({ stdout, errors, exitCode }).toEqual({ stdout: name + "\n", errors: "", exitCode: 0 });
  return stderr;
}

describe.concurrent.each([
  "betweenGlobalCollections",
  "viewOutlivesFirstViewOfItsBuffer",
  "localViewsOfSharedBuffers",
  "classEvaluatedByEachThread",
  "rootsOfOneThread",
  "parkedThreadsShareCarrier",
  "storesWithoutLocks",
  "sharedQueue",
  "requestsAndResponses",
  "fillsSharedArray",
  "stringsOfNumbers",
  "confinedHoldersThatAreShared",
])("%s", name => {
  test("with local collections", async () => {
    const log = await logOfLocalCollections(name);
    expect(log).toContain("[Local Eden");
    expect(log).toContain("[Local Full");
  });

  test("with local collections and the sharing analysis", async () => {
    expect(await logOfLocalCollections(name, analyzedExecutable)).toContain("[Local Eden");
  });

  test("lets no local cell get to another thread", async () => {
    expect(await run([executable, name], { BUN_JSC_verifyPublication: "2", BUN_JSC_logPublication: "1" })).toEqual({
      stdout: name + "\n",
      stderr: expect.stringMatching(/^(Marked: .*\r?\n)+$/),
      exitCode: 0,
    });
  });
});

test.concurrent.each(["largeViews", "largeTasks"])("%s leaves next to nothing to the global collector", async name => {
  const log = await logOfLocalCollections(name);
  expect(log).not.toContain("is suspended");
  expect(log).toContain("[Local Full");
  expect(Math.max(...Array.from(log.matchAll(/given up (\d+) kb/g), match => Number(match[1])))).toBeLessThan(256);
});

test.concurrent("a nursery grows while much of it survives", async () => {
  const log = await logOfLocalCollections("largeTasks", executable, { BUN_JSC_initialLocalNurserySize: "16384" });
  const survivors = Array.from(log.matchAll(/Local Eden.* survived (\d+) kb/g), match => Number(match[1]));
  expect(survivors[0]).toBeLessThan(64);
  expect(Math.max(...survivors)).toBeGreaterThan(96);
});

test.concurrent("a large heap is shared as a whole when the first thread starts", async () => {
  expect(await logOfLocalCollections("largeInputOfFirstThread")).toStartWith("[Local cells that survived are shared]");
});

test.concurrent("a cell that is shared while it is being made publishes the rest", async () => {
  const { stdout, stderr, exitCode } = await run([executable, "cellsMadeInSeveralSteps"], {
    BUN_JSC_verifyPublication: "1",
    BUN_JSC_shareAllSurvivors: "1",
    BUN_JSC_slowPathAllocsBetweenGCs: "1",
    BUN_JSC_logLocalCollection: "1",
  });
  expect(stderr).toContain("[Local cells that survived are shared]");
  // No other thread has such a cell yet, so behind the store is in time.
  expect(stderr.replace(/^(\[Local |PUBLICATION: (late|word|stack)).*\r?\n/gm, "")).toBe("");
  expect(stdout).toBe("cellsMadeInSeveralSteps\n");
  expect(exitCode).toBe(0);
});

test("local collection is suspended while much is published, and resumes", async () => {
  const log = await logOfLocalCollections("suspendedAndResumed");
  expect(log).toContain("is suspended");
  expect(log.slice(log.lastIndexOf("is suspended"))).toContain("[Local Eden");
});

test("the collector's timer rarely stops threads that collect locally", async () => {
  const { stdout, stderr, exitCode } = await run([executable, "busyForHundredTicks"], {
    BUN_JSC_useUnsoundLocalCollection: "1",
    BUN_JSC_localNurserySize: "131072",
    BUN_JSC_logGC: "1",
    BUN_GC_TIMER_INTERVAL: "10",
  });
  expect(stdout).toBe("busyForHundredTicks\n");
  expect(stderr.split(": START").length - 1).toBeWithin(2, 50);
  expect(exitCode).toBe(0);
});
