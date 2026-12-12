import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isArm64, isASAN, isLinux, isWindows, tempDir } from "harness";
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
  const names = [
    "young cells in old ones",
    "cells of other threads in frames",
    "trees that are passed around",
    "cells that change owners",
    "values in a large WeakMap",
    "cells behind cached properties",
  ];
  test.each(names)("%s stay alive", async name => {
    expect(await run([executable, name], { ["BUN_JSC_" + option]: "1" })).toEqual(printing(0, 0, 0, 0));
  });
  test.each(names)("%s stay alive when they are marked in batches", async name => {
    const env = { ["BUN_JSC_" + option]: "1", BUN_JSC_minBytesToMarkInBatches: "0" };
    expect(await run([executable, name], env)).toEqual(printing(0, 0, 0, 0));
  });
});

test.concurrent.each([
  [false, {}],
  [true, { BUN_JSC_minBytesToMarkInBatches: "0" }],
  [true, { BUN_JSC_minBytesToMarkInBatches: "0", BUN_JSC_numberOfGCMarkers: "1" }],
])("a small heap is marked in batches: %p with %j", async (inBatches, env) => {
  const { stdout, stderr, exitCode } = await run([executable, "cells that change owners"], {
    ...env,
    BUN_JSC_logGC: "1",
  });
  expect({ stdout, inBatches: stderr.includes("in batches"), exitCode }).toEqual({
    stdout: "[0,0,0,0]",
    inBatches,
    exitCode: 0,
  });
});

test.concurrent.each([
  [10, ""],
  [4, "--smol"],
])("each of four threads adds at most %d MB to eden %s", async (megabytes, BUN_OPTIONS) => {
  const { stdout, stderr, exitCode } = await run([executable, "garbage"], { BUN_JSC_logGC: "1", BUN_OPTIONS });
  expect(stdout).toBe("[0,0,0,0]");
  const edens = Array.from(stderr.matchAll(/ca=(\d+)/g), match => Number(match[1]) / 1024).sort((a, b) => a - b);
  // A collection can start an eighth late, and later than that if a thread has no core.
  expect(edens[edens.length >> 1]).toBeLessThan(4 * megabytes * 1.25);
  expect(exitCode).toBe(0);
});

test.concurrent("threads may allocate less during marking if most of their first cycle has survived", async () => {
  async function headroomAfter(name: string) {
    const env = { BUN_JSC_logGC: "1", WTF_numberOfProcessorCores: "8" };
    const { stdout, stderr, exitCode } = await run([executable, name], env);
    const [, beforeEden, afterEden] = stderr.split(/threads start|second collection/);
    // Nothing but the first of the two collects while the threads allocate.
    const collections = beforeEden?.match(/START/g)?.length;
    const headroom = Number(afterEden?.match(/ h=(\d+)/)?.[1]);
    expect({ stdout, collections, exitCode }).toEqual({ stdout: "[64,64,64,64]", collections: 1, exitCode: 0 });
    return headroom;
  }
  const [survives, dies] = await Promise.all(["first cycle survives", "first cycle dies"].map(headroomAfter));
  expect(survives).toBeLessThan(dies / 2);
});

test.concurrent.each([
  ["survive", "[48,48]"],
  ["die", "[0,0]"],
])("a full collection knows how much it will mark if promoted cells %s", async (fate, lengths) => {
  const env = { BUN_JSC_logGC: "1", BUN_JSC_numberOfGCMarkers: "4" };
  const { stdout, stderr, exitCode } = await run([executable, `promoted cells ${fate}`], env);
  expect({ stdout, exitCode }).toEqual({ stdout: lengths, exitCode: 0 });
  // Other threads log their sweeps in the same form, but with a time behind the size.
  const last = stderr.split("last round")[1].replaceAll(/=> \d+kb, [\d.]+ms/g, "");
  const [expected, marked] = [/expects (\d+)kb/, /=> (\d+)kb/].map(pattern => Number(last.match(pattern)?.[1]));
  // Each round promotes 375 KB.
  expect(Math.abs(expected - marked), stderr).toBeLessThan(150);
});

describe.concurrent("out of memory", () => {
  // 60% of what the cage holds. A thread finds no room in a page of the allocator in which another has a live block, and the blocks
  // of Linux for ARM64 lie in pages of 4 MB. That takes some 14 MB from a cage of any size.
  const [cageInMB, links] = isLinux && isArm64 ? [128, 800_000] : [64, 320_000];
  // With ASAN every other cell is a red zone.
  const smallCage = { BUN_JSC_markedBlockCageSizeInMB: `${isASAN ? 2 * cageInMB : cageInMB}` };
  const inSmallCage = (name: string) => run([executable, name, `${links}`], smallCage);

  test("each thread that fills the cage gets an error, and the room comes back", async () => {
    expect(await inSmallCage("all fill the cage")).toEqual(printing(...Array(4).fill("RangeError"), links));
  });

  test("a loop that cannot collect where it allocates gets the room back after an error", async () => {
    expect(await inSmallCage("fills in a row")).toEqual(printing(...Array(4).fill("RangeError")));
  });

  test("the garbage of a blocked thread is room for the others", async () => {
    expect(await inSmallCage("garbage of a blocked thread")).toEqual(printing(links, links, links));
  });

  test("new Thread() throws while the cage is full", async () => {
    expect(await inSmallCage("threads in a full cage")).toEqual(printing(true, "RangeError", links));
  });

  // ASAN does not start under such a limit.
  test.skipIf(!isLinux || isASAN)("new Thread() throws where the limit on address space leaves no room", async () => {
    const limitInKB = Math.ceil(statSync(executable).size / 1024) + 1_600_000;
    expect(
      await run(["sh", "-c", `ulimit -v ${limitInKB} && exec "$@"`, "sh", executable, "as many threads as fit"]),
    ).toEqual(printing("RangeError", 7, true));
  });
});
