import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "compiled-kernels-fixture.js");

const preemptedOnOneVM = {
  ON_THREAD: "1",
  BUN_JSC_jsThreadCarriers: "1",
  BUN_JSC_jsThreadSpareCarriers: "0",
  BUN_JSC_jsThreadTimeSlice: "50",
  BUN_JSC_useJSThreadInlineJoin: "0",
};

const run = (...cmd: string[]) => runWith({}, ...cmd);

async function runWith(env: Record<string, string>, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.each([
  ["as analyzed", ["--aot-testing=AnalyzeSharing"]],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("%s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled-kernels", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await run(bunExe(), "compile", ...flags, fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test("gives the answers of the interpreter", async () => {
    const [compiled, interpreted] = await Promise.all([
      run(executable, "answers"),
      run(bunExe(), "--useJSThreads", fixture, "answers"),
    ]);
    expect(interpreted).toEqual({ stdout: expect.stringContaining("answers"), stderr: "", exitCode: 0 });
    expect(compiled).toEqual(interpreted);
  });

  test.each([
    "countedLoopsPause",
    "loopsFindFieldOrUndefined",
    "loopSeesRemoval",
    "arithmeticFindsOnlyElements",
    "arithmeticStoresOnce",
  ])("%s", async name => {
    const [parallel, preempted] = await Promise.all([
      run(executable, name),
      runWith(preemptedOnOneVM, executable, name),
    ]);
    const passed = { stdout: name + "\n", stderr: "", exitCode: 0 };
    expect({ parallel, preempted }).toEqual({ parallel: passed, preempted: passed });
  });
});
