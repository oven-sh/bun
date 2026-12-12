// Runs alone: the collector paces itself by a clock, and this judges by the memory that a program holds.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { without } from "./harness/capabilities";
import { afterAll } from "./harness/default-timeout";
import { reads } from "./harness/reads";
import { run } from "./harness/run";
import { beforeAll, describe, testOneByOne as test } from "./supported";

const program = `
  import { edenGC, fullGC } from "bun:jsc";

  const tree = depth => (depth ? { left: tree(depth - 1), right: tree(depth - 1) } : { left: null, right: null });
  const count = node => (node.left ? 1 + count(node.left) + count(node.right) : 1);
  const forest = length => Array.from({ length }, () => tree(14));
  const countAll = trees => trees.reduce((sum, node) => sum + count(node), 0);

  const recent = new Array(16).fill(null);
  function churn(turns) {
    for (let i = 0, hash = 0; i < turns; i++) {
      for (let k = 0; k < 64; k++) hash = Math.imul(hash ^ (hash >> 15) ^ k, 16777619);
      recent[i & 15] = { hash, i, turns };
    }
  }

  function printGrowth(work) {
    const before = process.memoryUsage.rss();
    work();
    console.log(Math.round((process.memoryUsage.rss() - before) / 2 ** 20));
  }

  const cases = {
    shortLived() {
      const kept = forest(160);
      printGrowth(() => churn(6e6));
      return countAll(kept) + recent[0].hash;
    },
    oldArrayGrows() {
      const list = (globalThis.list = []);
      for (let i = 0; i < 1e5; i++) list.push(i);
      const before = fullGC();
      for (let i = 0; i < 4e5; i++) list.push(i);
      console.log(edenGC() - before);
    },
    allSurvive() {
      return countAll(forest(200));
    },
    longerLived() {
      const kept = forest(100);
      Bun.gc(true);
      churn(3e6);
      console.error("MEASURE");
      let sum = 0;
      for (let i = 0; i < 300; i++) sum += countAll(forest(3));
      return sum + countAll(kept);
    },
    dieOld() {
      globalThis.kept = new Uint8Array(32 << 20);
      Bun.gc(true);
      console.error("MEASURE");
      for (let i = 0; i < 60; i++) {
        globalThis.buffer = new Uint8Array(1 << 20);
        churn(2e5);
      }
    },
    largeMap() {
      const map = new Map();
      for (let i = 0; i < 1e6; i++) map.set(i, tree(0));
      Bun.gc(true);
      console.error("MEASURE");
      for (let i = 0; i < 5e5; i++) map.set((i * 7919) % 5e4, tree(3));
      return count(map.get(0));
    },
    weakChain() {
      const links = new WeakMap();
      const first = {};
      for (let i = 0, key = first; i < 24; i++) links.set(key, (key = { trees: forest(8) }));
      Bun.gc(true);
      console.error("MEASURE");
      for (let i = 0; i < 1200; i++) recent[0] = tree(14);
      return links.has(first);
    },
  };
  globalThis.result = cases[process.argv[2]]();
`;

const oneCore = {
  BUN_JSC_numberOfGCMarkers: "1",
  BUN_JSC_useStochasticMutatorScheduler: "0",
  BUN_JSC_gcIncrementScale: "1",
};

describe.skipIf(isASAN || isDebug || !without("locked environment"))("the collector of a compiled program", () => {
  let dir: ReturnType<typeof tempDir>;
  const executable = () => join(String(dir), isWindows ? "main.exe" : "main");

  beforeAll(async () => {
    dir = tempDir("aot-collection-pacing", { "main.js": program });
    const built = await run(
      [bunExe(), "build", "--compile", "--aot", "main.js", "--outfile", executable()],
      String(dir),
    );
    expect(built).toMatchObject({ exitCode: 0 });
  }, 120_000);
  afterAll(() => dir?.[Symbol.dispose]());

  async function runCase(name: string, options: Record<string, string> = {}) {
    const env = {
      ...bunEnv,
      BUN_GARBAGE_COLLECTOR_LEVEL: "0",
      BUN_JSC_useCollectionPacer: "1",
      // How fast the heap may grow depends on the memory of the machine.
      BUN_JSC_forceRAMSize: String(2 ** 35),
      ...options,
    };
    const ran = await run([executable(), name], String(dir), env);
    expect(ran).toMatchObject({ exitCode: 0 });
    return ran;
  }

  async function collectionsOf(name: string, options: Record<string, string> = {}) {
    const { stderr } = await runCase(name, { BUN_JSC_logGC: "1", ...options });
    const collections = stderr.split("MEASURE").at(-1)!.split(": START ").slice(1);
    expect(collections).not.toBeEmpty();
    return collections;
  }

  function expectAtMost(what: string, read: number, bound: number, unit: string) {
    reads(what, read, bound, unit);
    expect(read).toBeLessThanOrEqual(bound);
  }

  test("does not let short-lived garbage pile up beside a large heap", async () => {
    expectAtMost("growth", parseInt((await runCase("shortLived")).stdout), 64, "MB");
  });

  test("counts what an old array has grown by", async () => {
    expect(parseInt((await runCase("oldArrayGrows")).stdout)).toBeGreaterThan(1e6);
  });

  test("does not run early while everything survives", async () => {
    expectAtMost("a growing heap", (await collectionsOf("allSurvive")).length, 9, "collections");
  });

  test("backs off where a small eden promotes what is about to die", async () => {
    expectAtMost("batches of 3 MB", (await collectionsOf("longerLived")).length, 30, "collections");
  });

  test("frees old garbage early where that is cheap", async () => {
    const collections = await collectionsOf("dieOld", { BUN_JSC_numberOfGCMarkers: "1" });
    expect(collections.filter(log => log.includes("FullCollection"))).not.toBeEmpty();
  });

  test.each(["0", "1"])("finishes marking although a large Map keeps changing (pacer: %s)", async pacer => {
    const collections = await collectionsOf("largeMap", { ...oneCore, BUN_JSC_useCollectionPacer: pacer });
    const rounds = collections.map(log => log.split("i#").length - 1);
    expectAtMost("the longest collection", Math.max(...rounds), 16, "rounds of constraints");
  });

  test("does not pause longer with each link of a chain of WeakMap entries", async () => {
    const collections = await collectionsOf("weakChain", {
      ...oneCore,
      BUN_JSC_useGenerationalGC: "0",
      BUN_JSC_gcMaxHeapSize: String(100 << 20),
    });
    const longestPauses = collections
      .filter(log => log.includes("END]"))
      .map(log => Math.max(...Array.from(log.matchAll(/ p=([\d.]+)ms/g), match => Number(match[1]))));
    expectAtMost("the longest pause of the quietest collection", Math.min(...longestPauses), 8, "ms");
  });

  test("finishes marking although the large Map that a helper visits keeps changing", async () => {
    const collections = await collectionsOf("largeMap", {
      BUN_JSC_numberOfGCMarkers: "4",
      BUN_JSC_useStochasticMutatorScheduler: "0",
      BUN_JSC_useCollectionPacer: "0",
      BUN_JSC_gcMaxHeapSize: String(16 << 20),
    });
    const rounds = collections.map(log => log.split("i#").length - 1);
    expectAtMost("the longest collection", Math.max(...rounds), 12, "rounds of constraints");
  });
});
