import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, isWindows, tempDir } from "harness";
import { statSync } from "node:fs";
import { join } from "node:path";

let dir: ReturnType<typeof tempDir>;
let executable: string;

async function run(cmd: string[], env: Record<string, string> = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

function printing(...values: unknown[]) {
  return { stdout: JSON.stringify(values), stderr: "", exitCode: 0 };
}

beforeAll(async () => {
  dir = tempDir("threads-compiled-heap", {});
  executable = join(String(dir), isWindows ? "heap.exe" : "heap");
  const fixture = join(import.meta.dir, "compiled-heap-fixture.ts");
  expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
}, 120_000);

afterAll(() => dir[Symbol.dispose]());

describe.concurrent("a recursion that neither loops nor allocates", () => {
  test.each(["numbers", "fields", "methods", "getters", "closures", "tail calls"])(
    "stops for other threads: %s",
    async name => {
      expect(await run([executable, "stop", name])).toEqual(printing(true, true, true));
    },
  );

  test("finds the end of the stack", async () => {
    expect(await run([executable, "overflow"])).toEqual(printing(...Array(4).fill("RangeError")));
  });
});

describe.concurrent.each(["useGC", "collectContinuously", "verifyGC"])("with %s", option => {
  test.each(["young cells in old ones", "cells of other threads in frames"])("%s stay alive", async name => {
    expect(await run([executable, name], { ["BUN_JSC_" + option]: "1" })).toEqual(printing(0, 0, 0, 0));
  });
});

describe.concurrent("out of memory", () => {
  // With ASAN every other cell is a red zone.
  const smallCage = { BUN_JSC_markedBlockCageSizeInMB: isASAN ? "128" : "64" };

  test("each thread that fills the cage gets an error, and the room comes back", async () => {
    expect(await run([executable, "all fill the cage"], smallCage)).toEqual(
      printing(...Array(4).fill("RangeError"), 320_000),
    );
  });

  test("the garbage of a blocked thread is room for the others", async () => {
    expect(await run([executable, "garbage of a blocked thread"], smallCage)).toEqual(
      printing(320_000, 320_000, 320_000),
    );
  });

  test("new Thread() throws while the cage is full", async () => {
    expect(await run([executable, "threads in a full cage"], smallCage)).toEqual(printing(true, "RangeError", 320_000));
  });

  // ASAN does not start under such a limit.
  test.skipIf(!isLinux || isASAN)("new Thread() throws where the limit on address space leaves no room", async () => {
    const limitInKB = Math.ceil(statSync(executable).size / 1024) + 1_600_000;
    expect(
      await run(["sh", "-c", `ulimit -v ${limitInKB} && exec "$@"`, "sh", executable, "as many threads as fit"]),
    ).toEqual(printing("RangeError", 7, true));
  });
});
