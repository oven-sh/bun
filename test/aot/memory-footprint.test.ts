// Runs alone: it judges by the memory that a program holds.
import { afterAll, expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { release } from "node:os";
import { join } from "node:path";
import { isHardened } from "./hardened";
import { run } from "./harness/run";
import { beforeAll, testOneByOne as test } from "./supported";

const source = `
  import { heapStats } from "bun:jsc";
  import { existsSync, readdirSync, readFileSync, readlinkSync } from "node:fs";

  const MB = 1024 * 1024;
  const status = name => parseInt(readFileSync("/proc/self/status", "latin1").split(name + ":")[1]) / 1024;
  const item = i => ({ id: i, half: i / 2, name: "item" + (i % 64), list: [i, -i * 70000, undefined, null], empty: undefined });
  const items = count => Array.from({ length: count }, (_, i) => item(i));
  const recent = [];
  function churn(count) {
    for (let i = 0; i < count; i++) recent[i & 15] = item(i);
  }

  class Sparse {
    constructor(id) {
      this.id = id;
      ${Array.from({ length: 12 }, (_, i) => `this.field${i} = undefined;`).join(" ")}
    }
    describe() {
      return (this.description ??= "sparse " + this.id);
    }
  }

  const cases = {
    garbageBesideLiveData() {
      globalThis.kept = items(500_000);
      Bun.gc(true);
      const before = heapStats().heapCapacity;
      churn(3_000_000);
      return heapStats().heapCapacity / before;
    },
    garbageBehindLargeBuffer() {
      const before = process.memoryUsage.rss();
      globalThis.kept = new ArrayBuffer(128 * MB);
      churn(3_000_000);
      return (process.memoryUsage.rss() - before) / MB;
    },
    pagesOfExecutable() {
      const mappings = readFileSync("/proc/self/smaps", "utf8").split(process.execPath).slice(1);
      return mappings.reduce((sum, mapping) => sum + parseInt(mapping.split("Rss:")[1]), 0);
    },
    async releasesOnTimer() {
      const before = cases.pagesOfExecutable();
      const hasReleased = () => cases.pagesOfExecutable() < before * 0.9;
      const deadline = performance.now() + 2000;
      while (!hasReleased() && performance.now() < deadline) await Bun.sleep(10);
      return hasReleased();
    },
    async releasesOnTimerAfterWorker() {
      const started = new Int32Array(new SharedArrayBuffer(4));
      new Worker(new URL("./worker.js", import.meta.url)).postMessage(started);
      Atomics.wait(started, 0, 0);
      return cases.releasesOnTimer();
    },
    holdsUserfaultfd() {
      const paths = readdirSync("/proc/self/fd").map(name => "/proc/self/fd/" + name);
      return paths.some(path => existsSync(path) && readlinkSync(path).includes("userfaultfd"));
    },
    sparse() {
      const all = (globalThis.kept = Array.from({ length: 100_000 }, (_, i) => new Sparse(i)));
      all[1].field7 = all[1].describe();
      Bun.gc(true);
      return { size: heapStats().heapSize, printed: Bun.inspect(all.slice(0, 3)) };
    },
    async coldHeap() {
      const kept = items(500_000);
      Bun.gc(true);
      const [anon, { heapSize }] = [status("RssAnon"), heapStats()];
      const hasShrunk = () => status("RssAnon") < anon - heapSize / MB / 2;
      const deadline = performance.now() + 10_000;
      while (!hasShrunk() && performance.now() < deadline) await Bun.sleep(10);
      const shrank = hasShrunk();
      for (let i = 0; i < kept.length; i += 3) kept[i].list = item(i).list;
      Bun.gc(true);
      return { shrank, isIntact: kept.every((value, i) => Bun.deepEquals(value, item(i), true)) };
    },
  };
  console.log(JSON.stringify(await cases[process.argv[2]]()));
`;

const dir = tempDir("aot-memory-footprint", {
  "main.js": source,
  "worker.js": `self.onmessage = ({ data }) => { Atomics.store(data, 0, 1); Atomics.notify(data, 0); process.exit(); };`,
});
afterAll(() => dir[Symbol.dispose]());
const pathOf = (name: string) => join(String(dir), isWindows ? `${name}.exe` : name);

async function build(name: string, variables = {}, flags: string[] = []) {
  const command = [bunExe(), "compile", "main.js", ...flags, "--outfile", pathOf(name)];
  expect(await run(command, String(dir), { ...bunEnv, ...variables })).toMatchObject({ exitCode: 0 });
}

async function ask(question: string, variables = {}, name = "main") {
  const env = { ...bunEnv, BUN_OPTIONS: undefined, ...variables };
  const { stdout, stderr, exitCode } = await run([pathOf(name), question], String(dir), env);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return JSON.parse(stdout);
}

const isInstrumented = isASAN || isDebug;
const hasUserfaultfd =
  isLinux &&
  !isHardened &&
  Bun.semver.satisfies(/^\d+\.\d+\.\d+/.exec(release())![0], ">=6.10") &&
  /^Seccomp:\s*0$/m.test(readFileSync("/proc/self/status", "latin1")) &&
  (await Bun.file("/proc/sys/vm/unprivileged_userfaultfd").exists());

beforeAll(() => Promise.all([build("main"), build("sparse", { BUN_JSC_useAOTSparseInstanceFields: "1" })]));

test.skipIf(isInstrumented)("short-lived garbage does not get room in proportion to the live heap", async () => {
  // The growth factors give 3. What the pacer gives depends on the speed of the machine.
  expect(await ask("garbageBesideLiveData")).toBeLessThan(2.4);
});

test.skipIf(isInstrumented)("a heap size that is set by hand is kept to", async () => {
  expect(await ask("garbageBesideLiveData", { BUN_JSC_largeHeapSize: "300000000" })).toBeGreaterThan(2.5);
});

test.skipIf(isInstrumented || !isLinux)("a large buffer does not put off the next collection", async () => {
  expect(await ask("garbageBehindLargeBuffer")).toBeLessThan(100);
});

test.skipIf(!hasUserfaultfd)("--smol keeps fewer pages of the executable mapped", async () => {
  expect(await ask("pagesOfExecutable", { BUN_OPTIONS: "--smol" })).toBeLessThan(
    (await ask("pagesOfExecutable")) * 0.7,
  );
});

test.skipIf(!hasUserfaultfd && !(isLinux && isHardened))("--smol holds a userfaultfd unless hardened", async () => {
  await build("smol", {}, ["--compile-exec-argv=--smol"]);
  expect(await ask("holdsUserfaultfd", {}, "smol")).toBe(!isHardened);
});

test.skipIf(isInstrumented || !hasUserfaultfd)(
  "--smol unmaps what the start used, but not once a Worker has run",
  async () => {
    const variables = { BUN_OPTIONS: "--smol", BUN_GC_TIMER_INTERVAL: "200" };
    const answers = await Promise.all([
      ask("releasesOnTimer", variables),
      ask("releasesOnTimerAfterWorker", variables),
    ]);
    expect(answers).toEqual([true, false]);
  },
);

test("with useAOTSparseInstanceFields, a field takes no room until it has a value", async () => {
  const [plain, sparse] = await Promise.all([ask("sparse"), ask("sparse", {}, "sparse")]);
  expect(sparse.printed).toBe(plain.printed);
  expect(sparse.size).toBeLessThan(plain.size * 0.7);
});

test.skipIf(isInstrumented || !hasUserfaultfd)(
  "with blockCompressionDelayMS, a cold heap shrinks and reads back the same",
  async () => {
    expect(await ask("coldHeap", { BUN_JSC_blockCompressionDelayMS: "50" })).toEqual({ shrank: true, isIntact: true });
  },
);
