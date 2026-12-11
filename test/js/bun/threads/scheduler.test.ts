import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "scheduler-fixture.js");

const oneCarrier = {
  BUN_JSC_jsThreadCarriers: "1",
  BUN_JSC_jsThreadSpareCarriers: "0",
  BUN_JSC_jsThreadStacksPerCarrier: "1",
  BUN_JSC_jsThreadTimeSlice: "50",
};
const eightCarriers = { BUN_JSC_jsThreadCarriers: "8" };

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const cases = [
  "state of a Thread",
  "preemption",
  "many blocked Threads",
  "each Thread ends its own holds",
  "a bound function with many arguments blocks",
  "a child does not wait for its parent's timer",
  "an event loop lets a blocked Thread of its VM go on",
];
// See "What Threads of one carrier still share" in docs/Threads.md of JavaScriptCore.
const casesThatNeedOwnCarriers = [
  "Threads that block and then use timers",
  "a wait below native code for a Thread of the same stack",
];

function testCases(command: () => string[]) {
  const passesWith = (env: object) => async (name: string) =>
    expect(await run([...command(), name], env)).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });

  test.concurrent.each([...cases, ...casesThatNeedOwnCarriers])("eight carriers: %s", passesWith(eightCarriers));
  test.concurrent.each(cases)("no lending: %s", passesWith({ ...eightCarriers, BUN_JSC_useJSThreadLending: "0" }));
  test.concurrent.each(cases)("one carrier: %s", passesWith(oneCarrier));
  test.todo.each(casesThatNeedOwnCarriers)("one carrier: %s", passesWith(oneCarrier));
}

describe("bun --useJSThreads", () => testCases(() => [bunExe(), "--useJSThreads", fixture]));

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  const executable = () => join(String(dir), "scheduler");

  beforeAll(async () => {
    dir = tempDir("threads-scheduler", {});
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable()])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  testCases(() => [executable()]);
});
