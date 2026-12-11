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
beforeAll(async () => {
  dir = tempDir("threads-compiled-local-collection", {});
  executable = join(String(dir), isWindows ? "program.exe" : "program");
  const fixture = join(import.meta.dir, "compiled-local-collection-fixture.js");
  const command = [bunExe(), "compile", "--aot-testing=PublishCells", fixture, "--outfile", executable];
  expect(await run(command)).toMatchObject({ exitCode: 0 });
}, 120_000);
afterAll(() => dir[Symbol.dispose]());

async function logOfLocalCollections(name: string) {
  const { stdout, stderr, exitCode } = await run([executable, name], {
    BUN_JSC_useUnsoundLocalCollection: "1",
    BUN_JSC_localNurserySize: "131072",
    BUN_JSC_logLocalCollection: "1",
    BUN_JSC_scribbleFreeCells: "1",
    BUN_JSC_jsThreadCarriers: "3",
    BUN_JSC_contendedWritesToStripeMap: "1",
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
])("%s", name => {
  test("with local collections", async () => {
    const log = await logOfLocalCollections(name);
    expect(log).toContain("[Local Eden");
    expect(log).toContain("[Local Full");
  });

  test("lets no local cell get to another thread", async () => {
    expect(await run([executable, name], { BUN_JSC_verifyPublication: "2", BUN_JSC_logPublication: "1" })).toEqual({
      stdout: name + "\n",
      stderr: expect.stringMatching(/^(Marked: .*\r?\n)+$/),
      exitCode: 0,
    });
  });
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
