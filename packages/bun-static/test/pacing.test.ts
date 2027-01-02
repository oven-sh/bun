import { describe, expect, test } from "bun:test";
import { release } from "node:os";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const hugePages = Bun.file("/sys/kernel/mm/transparent_hugepage/enabled");
const canJoinPages =
  process.arch === "x64" &&
  parseFloat(release()) > 6 &&
  (await hugePages.exists()) &&
  !(await hugePages.text()).includes("[never]");

const env = { ...bunEnv, BUN_STATIC_STATS: "1" };
const collectionsIn = (stats: string) => Number(/collections: (\d+)/.exec(stats)?.[1]);
async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return { stdout, collections: collectionsIn(stderr) };
}
const build = (cwd: string) =>
  run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", "inference");

const SIZE = `import { readFileSync } from "node:fs";
const kilobytes = name => parseInt(readFileSync("/proc/self/smaps_rollup", "utf8").split(name + ":")[1]);`;

describe.concurrent.skipIf(!hasTier || isASAN)("the pages of a small program in parts", () => {
  test("come a few at a time", async () => {
    using cwd = tempDir("bun-static-pacing", {
      "main.mjs": `${SIZE}
const kept = [];
let last = kilobytes("Anonymous"), most = 0;
for (let n = 0; n < 100; n++) {
  for (let k = 0; k < 100; k++) kept.push("x".repeat(1000 + process.argv.length).toUpperCase());
  Bun.gc(true);
  most = Math.max(most, -last + (last = kilobytes("Anonymous")));
}
console.log(most, kept.length);`,
    });
    await build(cwd);
    expect(parseInt((await run(cwd, "./main")).stdout)).toBeLessThan(1500);
  }, 300_000);

  test.skipIf(!canJoinPages)(
    "become huge once they are full",
    async () => {
      using cwd = tempDir("bun-static-pacing", {
        "main.mjs": `${SIZE}
const kept = Array.from({ length: 12000 + process.argv.length }, () => "x".repeat(1000).toUpperCase());
const isJoined = () => kilobytes("AnonHugePages") >= 8192;
for (const end = Date.now() + 6e4; !isJoined() && Date.now() < end; ) Bun.gc(true);
console.log(isJoined(), kept.every(text => text[999] === "X"));`,
      });
      await build(cwd);
      expect((await run(cwd, "./main")).stdout).toBe("true true\n");
    },
    300_000,
  );

  // Or each small one would fault again whenever they have been given back.
  test.skipIf(!canJoinPages)(
    "may be huge as soon as the heap has grown past them",
    async () => {
      using cwd = tempDir("bun-static-pacing", {
        "main.mjs": `import { readFileSync } from "node:fs";
globalThis.kept = process.argv[2] === "buffer" ? new Uint8Array(15e6).fill(1) : Array.from({ length: 14000 }, () => "x".repeat(1000).toUpperCase());
let size = 0;
for (const [, kilobytes, flags] of readFileSync("/proc/self/smaps", "utf8").matchAll(/Anonymous: +([0-9]+)[^]*?VmFlags:(.*)/g))
  if (flags.includes(" hg")) size += +kilobytes;
console.log(size);`,
      });
      await build(cwd);
      for (const kind of ["buffer", "strings"])
        expect(parseInt((await run(cwd, "./main", kind)).stdout)).toBeGreaterThan(8000);
    },
    300_000,
  );

  test("are not joined while they have untouched buffers", async () => {
    using cwd = tempDir("bun-static-pacing", {
      "main.mjs": `${SIZE}
const kept = Array.from({ length: 70 + process.argv.length }, () => [new Uint8Array(2e5), "x".repeat(4000).toUpperCase()]);
Bun.gc(true);
const before = kilobytes("Anonymous");
for (let time; (time = process.cpuUsage()).user + time.system < 1e6; ) Bun.gc(true);
console.log(kilobytes("Anonymous") - before, kept.length);`,
    });
    await build(cwd);
    expect(parseInt((await run(cwd, "./main")).stdout)).toBeLessThan(3000);
  }, 300_000);
});

// Each step is followed by so many times its time in work that allocates nothing, however fast the machine is.
const REPEAT = `const work = +process.argv[2];
function repeat(count, step) {
  for (let n = 0; n < count; n++) {
    const start = performance.now();
    step(n);
    for (const end = start + (performance.now() - start) * (1 + work); performance.now() < end; );
  }
}`;
const RING = `${REPEAT}
const ring = new Array(+process.argv[3]).fill(null);
repeat(3000, step => {
  for (let n = 1000 * step; n < 1000 * (step + 1); n++) ring[n % ring.length] = { n, list: [n, 1], name: "n" + n };
});
console.log(ring.every(item => item.name === "n" + item.list[0]));`;

describe.concurrent.skipIf(!hasTier || isASAN)("while collections take", () => {
  test("little of the time, the heap has less room to grow", async () => {
    using cwd = tempDir("bun-static-pacing", {
      "main.mjs": `${REPEAT}
const kept = [], ring = new Array(4000).fill(null);
repeat(200, step => { for (let n = 0; n < 1000; n++) kept.push({ n, step, next: null }); });
repeat(10000, step => { for (let n = 0; n < 1000; n++) ring[(step % 4) * 1000 + n] = { n, step, next: null }; });
console.log(kept.length, ring[0].step);`,
    });
    await build(cwd);
    const { stdout, collections } = await run(cwd, "./main", "12");
    expect(stdout).toBe("200000 9996\n");
    expect(collections).toBeGreaterThan(145);
  }, 300_000);

  test("little of the time, the heap does not grow after many holes have been filled", async () => {
    using cwd = tempDir("bun-static-pacing", {
      "main.mjs": `${REPEAT}
const kept = [], ring = new Array(4000).fill(null);
if (process.stdin.isTTY) await new Promise(resolve => process.stdin.once("data", () => resolve(process.stdin.pause())));
repeat(600, step => { for (let n = 0; n < 1000; n++) (kept[step] ??= []).push({ n, step, next: null }); });
repeat(600, step => (kept[step] = kept[step].filter(item => item.n % 16 === 0)));
Bun.gc(true);
repeat(20000, step => {
  for (let n = 0; n < 1000; n++) ring[(step % 4) * 1000 + n] = { n, step, next: null };
  // This one fits none of the holes.
  ring[0].next = new Uint8Array(300);
});
console.log(kept.flat().length, ring[0].step);`,
    });
    await build(cwd);
    const { stdout, collections } = await run(cwd, "./main", "4");
    expect(stdout).toBe("37800 19996\n");
    expect(collections).toBeGreaterThan(110);

    // Not if somebody at a terminal would have to wait for it.
    let output = "";
    const { promise, resolve } = Promise.withResolvers<void>();
    await using terminal = new Bun.Terminal({
      data: (_, bytes) => void (/collections: \d+\D/.test((output += Buffer.from(bytes))) && resolve()),
    });
    await using proc = Bun.spawn({ cmd: ["./main", "4"], cwd: `${cwd}`, env, terminal });
    terminal.write("\n");
    expect(await proc.exited).toBe(0);
    await promise;
    expect(collectionsIn(output)).toBeLessThan(110);
  }, 300_000);

  test("much of the time, there are fewer of them", async () => {
    using cwd = tempDir("bun-static-pacing", { "main.mjs": RING });
    await build(cwd);
    const [busy, calm] = await Promise.all(["0", "12"].map(work => run(cwd, "./main", work, "400000")));
    expect([busy.stdout, calm.stdout]).toEqual(["true\n", "true\n"]);
    expect(busy.collections / calm.collections).toBeLessThan(0.8);
  }, 300_000);
});

test.skipIf(!hasTier || isASAN)(
  "a small program in parts that keeps nothing collects every few hundred kilobytes",
  async () => {
    using cwd = tempDir("bun-static-pacing", {
      "main.mjs": `${REPEAT}
const ring = [];
repeat(1000, n => (ring[n % 2] = new Uint8Array(3e4).fill(n)));
console.log(ring[0][0]);`,
    });
    await build(cwd);
    const { stdout, collections } = await run(cwd, "./main", "12");
    expect(stdout).toBe("230\n");
    expect(collections).toBeGreaterThan(100);
  },
  300_000,
);

describe.skipIf(!hasTier || isASAN)("the collections for handles", () => {
  test("take no longer once a large heap has died", async () => {
    using cwd = tempDir("bun-static-pacing", {
      "main.mjs": `const length = process.argv.length && 150000;
const held = [Array.from({ length }, (_, id) => ({ id, name: "n" + id, tags: [id] }))];
const recent = [];
function time() {
  const start = process.cpuUsage();
  for (let n = 0; n < 30000; n++) recent[n % 4] = new Response("a");
  const { user, system } = process.cpuUsage(start);
  return user + system;
}
const best = () => Math.min(...Array.from({ length: 5 }, time));
const before = best();
held.push(Array.from({ length: 300 }, () => new Uint8Array(1 << 20)));
held.pop();
Bun.gc(true);
console.log(best() / before, held[0][before % 1000].name);`,
    });
    await run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", "parts");
    expect(parseFloat((await run(cwd, "./main")).stdout)).toBeLessThan(4);
  }, 300_000);
});
