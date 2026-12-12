import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

let dir: ReturnType<typeof tempDir>;
let executable: string;

beforeAll(async () => {
  dir = tempDir("threads-compiled-ordering", {});
  executable = join(String(dir), isWindows ? "program.exe" : "program");
  const fixture = join(import.meta.dir, "compiled-ordering-fixture.js");
  const cmd = [bunExe(), "compile", "--aot-testing=ShareEverything", fixture, "--outfile", executable];
  expect(await run(cmd)).toMatchObject({ exitCode: 0 });
}, 120_000);

afterAll(() => dir[Symbol.dispose]());

// These fail where threads have fallen back to locking, which gives the same answers.
describe.concurrent("owners", () => {
  async function countsOf(name: string) {
    // A collection drops the tags.
    const result = await run([executable, name], { BUN_JSC_logJSThreadScheduler: "1", BUN_JSC_useGC: "0" });
    const counts = /(\d+) locks by stubs, (\d+) cells taken from owners, (\d+) fences/;
    expect(result).toEqual({ stdout: name + "\n", stderr: expect.stringMatching(counts), exitCode: 0 });
    const [locks, taken, fences] = counts.exec(result.stderr)!.slice(1).map(Number);
    return { locks, taken, fences };
  }

  test.each(["ownArray", "ownMap", "ownObject"])("%s is changed 200,000 times without its lock", async name => {
    expect((await countsOf(name)).locks).toBeLessThan(10_000);
  });

  test("another thread fences the owner, and then locks", async () => {
    const { locks, taken, fences } = await countsOf("listsOfAnotherThread");
    expect(taken).toBeGreaterThanOrEqual(1000);
    expect(fences).toBeGreaterThan(0);
    expect(locks).toBeGreaterThan(100_000);
  });

  test("the interpreter takes a cell from its owner before it locks it", async () => {
    expect((await countsOf("interpreterStoresToListsOfAnotherThread")).taken).toBeGreaterThanOrEqual(1000);
  });
});

test.each([
  "poppedElementStaysGone",
  "refillAfterPop",
  "refillAfterStoreOfLength",
  "refillByStoreAtLength",
  "refillIsReadInLoop",
  "refillIsReadByInterpreter",
  "refillIsReadByStub",
  "refillIsReadByRuntime",
  "loopsFindNoHoleBelowLength",
  "elementsAreOfOneKindOrTheOther",
  "copiesHaveValueOfEachKey",
  "newPropertiesAreInTheirStorage",
  "entriesAreWholeWhileTableGrows",
  "closureIsCalledWhileItGetsProperty",
  "storesToRowsSurviveTheirGrowth",
  "searchesGetPastLoopThatLocks",
])("%s", async name => {
  expect(await run([executable, name])).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
});

test("elementsInFrontOfSpliceStay", async () => {
  const name = "elementsInFrontOfSpliceStay";
  const cmd = [executable, name];
  // A reader has to be preempted in the middle of a read, which is likely only if the threads share a core.
  if (isLinux && Bun.which("taskset")) {
    const [, core] = /Cpus_allowed_list:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))!;
    cmd.unshift("taskset", "-c", core);
  }
  expect(await run(cmd, { BUN_JSC_jsThreadCarriers: "8" })).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
});
