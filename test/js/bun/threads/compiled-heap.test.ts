import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isArm64, isASAN, isDebug, isLinux, isWindows, libcPathForDlopen, tempDir } from "harness";
import { statSync } from "node:fs";
import { join } from "node:path";
import { dependsOnLoad } from "../../../../scripts/ci-retries";
import { hasHardenedMalloc } from "../../../aot/hardened-malloc";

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
  if (option === "verifyGC") {
    test.each(names)("%s stay alive when they are marked by plans", async name => {
      const env = { BUN_JSC_verifyGC: "1", BUN_JSC_verifySoloMarking: "1" };
      expect(await run([executable, name], env)).toEqual(printing(0, 0, 0, 0));
    });
  }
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
  // The scheduler for fewer than four cores does not log the size.
  const env = { BUN_JSC_logGC: "1", BUN_JSC_useStochasticMutatorScheduler: "1", BUN_OPTIONS };
  const { stdout, stderr, exitCode } = await run([executable, "garbage"], env);
  expect(stdout).toBe("[0,0,0,0]");
  const edens = Array.from(stderr.matchAll(/ca=(\d+)/g), match => Number(match[1]) / 1024).sort((a, b) => a - b);
  // A collection can start an eighth late, and later than that if a thread has no core.
  expect(edens[edens.length >> 1], dependsOnLoad).toBeLessThan(4 * megabytes * 1.25);
  expect(exitCode).toBe(0);
});

test.concurrent("threads may allocate less during marking if most of their first cycle has survived", async () => {
  async function headroomAfter(name: string) {
    // With an inherited --smol the threads would fill eden.
    const env = { BUN_JSC_logGC: "1", WTF_numberOfProcessorCores: "8", BUN_OPTIONS: "" };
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

test.skipIf(!isLinux || isASAN)("without huge pages, a thread on one core faults in its own heap", async () => {
  const withoutHugePages = `
    const [, libc, ...cmd] = process.argv, PR_SET_THP_DISABLE = 41;
    const { symbols } = require("bun:ffi").dlopen(libc, { prctl: { args: Array(5).fill("usize"), returns: "i32" } });
    if (symbols.prctl(PR_SET_THP_DISABLE, 1, 0, 0, 0)) throw new Error("prctl failed");
    process.exit(Bun.spawnSync({ cmd, stdout: "inherit", stderr: "inherit" }).exitCode ?? 1);`;
  const cmd = [bunExe(), "-e", withoutHugePages, libcPathForDlopen(), executable, "part of page faults"];
  async function ownPartOn(cores: number) {
    const { stdout, stderr, exitCode } = await run(cmd, { WTF_numberOfProcessorCores: `${cores}`, BUN_JSC_useGC: "0" });
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    return JSON.parse(stdout)[0];
  }
  expect(await ownPartOn(1)).toBeGreaterThan(0.9);
  // Nothing is faulted in ahead where pages are larger than 4 KB.
  if (!isArm64 && !hasHardenedMalloc) expect(await ownPartOn(2), dependsOnLoad).toBeLessThan(0.9);
});

describe.concurrent("out of memory", () => {
  // 60% of what the cage holds. A thread finds no room in a page of the allocator in which another has a live block, and the blocks
  // of Linux for ARM64 lie in pages of 4 MB. That takes some 14 MB from a cage of any size.
  const [cageInMB, links] = isLinux && isArm64 ? [128, 800_000] : [64, 320_000];
  // With ASAN every other cell is a red zone.
  const smallCage = { BUN_JSC_markedBlockCageSizeInMB: `${isASAN ? 2 * cageInMB : cageInMB}` };
  const inSmallCage = (name: string, ...more: string[]) => run([executable, name, `${links}`, ...more], smallCage);

  test("each thread that fills the cage gets an error, and the room comes back", async () => {
    expect(await inSmallCage("all fill the cage")).toEqual(printing(...Array(4).fill("RangeError"), links));
  });

  test("a loop that cannot collect where it allocates gets the room back after an error", async () => {
    const kinds = ["records", "keys", "records", "matches"];
    if (!hasHardenedMalloc) {
      return expect(await inSmallCage("fills in a row", ...kinds)).toEqual(printing(...Array(4).fill("RangeError")));
    }
    // The room stays with the records, so the others may get their error early. The reserve has to last all the same.
    expect(await inSmallCage("fills in a row", ...kinds, ...kinds)).toEqual({
      stdout: expect.stringMatching(/^\[("RangeError",(\d+|"RangeError"),?){4}\]$/),
      stderr: "",
      exitCode: 0,
    });
  });

  test("the garbage of a blocked thread is room for the others", async () => {
    expect(await inSmallCage("garbage of a blocked thread")).toEqual(printing(links, links, links));
  });

  test("new Thread() throws while the cage is full", async () => {
    // With hardened malloc the room stays with the links, and the heap of a thread needs other kinds of cells.
    const afterward = hasHardenedMalloc ? "RangeError" : links;
    expect(await inSmallCage("threads in a full cage")).toEqual(printing(true, "RangeError", afterward));
  });

  // ASAN does not start under such a limit.
  test.skipIf(!isLinux || isASAN)("new Thread() throws where the limit on address space leaves no room", async () => {
    const limitInKB = Math.ceil(statSync(executable).size / 1024) + 1_600_000;
    expect(
      await run(["sh", "-c", `ulimit -v ${limitInKB} && exec "$@"`, "sh", executable, "as many threads as fit"]),
    ).toEqual(printing("RangeError", 7, true));
  });
});

describe.skipIf(!hasHardenedMalloc || isASAN || isDebug).concurrent("with hardened malloc", () => {
  const kinds = () => join(String(dir), "kinds");

  beforeAll(async () => {
    const fixture = join(import.meta.dir, "compiled-heap-kinds-fixture.ts");
    expect(await run([bunExe(), "compile", fixture, "--outfile", kinds()])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  test("what one thread has freed is room for the same kind of cell on another", async () => {
    expect(await run([kinds(), "kindsThatAreNotReused"])).toEqual(printing());
  });

  test("an address keeps its kind of cell while threads come and go", async () => {
    expect(await run([kinds(), "kindsThatMix"])).toEqual(printing());
  });

  test("a Worker ends with blocks that its threads have had", async () => {
    expect(await run([kinds(), "reuseInWorkers"])).toEqual(printing([], 0, [], 0, [], 0));
  });

  test("the entries of a striped Map lie with those of other Maps", async () => {
    const env = { BUN_JSC_contendedWritesToStripeMap: "1" };
    expect(await run([kinds(), "countTablesOfStripedMap"], env)).toEqual(printing(true, 0, 0, 20_000));
  });
});

describe.skipIf(!hasHardenedMalloc || isASAN || isDebug).concurrent("the pages of retired cells", () => {
  const retired = () => join(String(dir), "retired");

  beforeAll(async () => {
    const fixture = join(import.meta.dir, "compiled-heap-retired-fixture.ts");
    expect(await run([bunExe(), "compile", fixture, "--outfile", retired()])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  test("are not released under a thread that takes them", async () => {
    expect(await run([retired(), "race"])).toEqual(printing(...Array(8).fill(0)));
  }, 60_000);

  test.each(["blocked", "in their event loops", "ended"])(
    "are released while the main thread is in join() and the others are %s",
    async where => {
      const limitInMB = 24;
      const { stdout, ...rest } = await run([retired(), "idle", where, String(limitInMB)]);
      expect(rest).toEqual({ stderr: "", exitCode: 0 });
      const { busy, idle, damaged } = JSON.parse(stdout);
      expect(damaged).toEqual(Array(8).fill(0));
      expect(busy, dependsOnLoad).toBeGreaterThan(limitInMB);
      expect(idle, dependsOnLoad).toBeLessThan(limitInMB);
    },
    60_000,
  );
});
