import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { runInterpreted } from "./schedules";

const fixture = join(import.meta.dir, "compiled-events-fixture.js");

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.each([
  ["as analyzed", []],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("%s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled-events", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await run(bunExe(), "compile", ...flags, fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.each(["tableOfPromises", "tableOfTicks", "tableOfListeners", "tableOfStreams", "tableOfProperties"])(
    "%s is as in the interpreter",
    async name => {
      const [compiled, interpreted] = await Promise.all([run(executable, name), runInterpreted(fixture, name)]);
      expect(interpreted).toEqual({ stdout: expect.stringContaining(name), stderr: "", exitCode: 0 });
      expect(compiled).toEqual(interpreted);
    },
  );

  test.each([
    "makerSettlesWhileOtherListens",
    "makerAwaitsWhileOtherSettles",
    "makerFollowsWhileOtherSettles",
    "makerAddsTwoHandlersWhileOtherSettles",
    "bothSettle",
    "listOfResultsIsFilledWhileItGrows",
    "generatorGivesEachValueOnce",
    "functionGrowsOnTwoThreads",
    "privateNameIsReadWhileObjectGrows",
    "listenersOfOneEmitterAreAllKept",
    "onceFiresOnce",
    "ticksStayOnTheirThread",
    "hooksSeeTicksOfThreads",
    "lazyStreamHasOneOwner",
    "streamsRefuseOtherThreads",
    "serversKeepTheirOwnHeaders",
  ])("%s", async name => {
    expect(await run(executable, name)).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  });

  test("eachThreadFindsTheTableOfHeaders, on one carrier", async () => {
    const name = "eachThreadFindsTheTableOfHeaders";
    await using proc = Bun.spawn({
      cmd: [executable, name],
      env: {
        ...bunEnv,
        BUN_JSC_jsThreadCarriers: "1",
        BUN_JSC_jsThreadSpareCarriers: "0",
        BUN_JSC_jsThreadTimeSlice: "50",
        BUN_JSC_jsThreadsPreemptAtPolls: "1000",
      },
      stderr: "pipe",
    });
    expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual([name + "\n", "", 0]);
  });
});
