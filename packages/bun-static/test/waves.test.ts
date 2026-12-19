import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: { ...bunEnv, BUN_STATIC_STATS: "1" } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return { stdout, collections: Number(/collections: (\d+)/.exec(stderr)?.[1]) };
}
const build = (cwd: string, ...flags: string[]) =>
  run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", ...flags);

const WAVE = `import { readFileSync } from "node:fs";
const status = name => parseInt(readFileSync("/proc/self/status", "utf8").split(name + ":")[1]) >> 10;
let current = null;
function grow(size, parent) {
  const node = { parent, size, left: null, right: null };
  if (size > 1) node.left = grow(size >> 1, node), node.right = grow(size - (size >> 1), node);
  return node;
}
function sum(node) {
  if (!node) return 0;
  const { left, right, parent } = node;
  // A stale word would keep all of it.
  node.left = node.right = node.parent = null;
  return (parent ? parent.size % 7 : 0) + sum(left) + sum(right);
}
const wave = size => sum((current = grow(size, current)));`;

describe.concurrent.skipIf(!hasTier || isASAN)("a heap that swells and dies", () => {
  test.each([
    ["closed", 1.3, []],
    ["in parts", 1.7, ["--without", "inference"]],
  ])(
    "is not marked all the way up each time, and does not creep: %s",
    async (_, most, flags) => {
      using cwd = tempDir("bun-static-waves", {
        "main.mjs": `${WAVE}
let total = 0, early = 0;
for (let n = 0; n < 300; n++) {
  total += wave(1e5 + process.argv.length);
  if (n === 30) early = status("VmHWM");
}
console.log(total);
console.log(status("VmHWM") < 1.5 * early);`,
      });
      await build(cwd, ...flags);
      const { stdout, collections } = await run(cwd, "./main");
      expect(stdout).toBe(`${parseInt((await run(cwd, bunExe(), "main.mjs")).stdout)}\ntrue\n`);
      expect(collections / 300).toBeLessThan(most);
    },
    300_000,
  );

  test("gives back the pages of one high crest while it stays busy", async () => {
    using cwd = tempDir("bun-static-waves", {
      "main.mjs": `${WAVE}
for (let n = 0; n < 3; n++) wave(2e6 + process.argv.length);
let n = 0;
while (status("RssAnon") > status("VmHWM") / 4 && ++n < 2000) wave(5e4);
console.log(n < 2000);`,
    });
    await build(cwd, "--without", "inference");
    // The clock has a say in where the last full collection falls. With or without a crest, no other may follow it.
    let tries = 0;
    while (++tries < 10 && (await run(cwd, "./main")).stdout !== "true\n");
    expect(tries).toBeLessThan(10);
  }, 300_000);

  test("does not count on pages that it gives back", async () => {
    using cwd = tempDir("bun-static-waves", {
      "main.mjs": `${WAVE}
const state = { lists: [], texts: new Array(200).fill("") };
function swell(size) {
  for (let n = 0; n < size; n++) state.lists.push(Array.from({ length: 1000 }, (_, id) => ({ id, self: null, child: { id, parent: null } })));
  for (const list of state.lists) list.length = 0;
}
let returns = 0, last = 0;
for (let round = 0; round < 3; round++) {
  swell(+process.argv[2]);
  for (let n = 0; n < 40000; n++) {
    state.texts[n % 200] = ("ab" + n).repeat(4000).toUpperCase();
    if (n % 100 === 0) returns += last - (last = status("RssAnon")) > 8;
  }
}
console.log(returns);`,
    });
    await build(cwd, "--without", "inference");
    for (const size of ["400", "600", "800"]) expect(+(await run(cwd, "./main", size)).stdout).toBeLessThan(12);
  }, 300_000);

  test("does not mark all that is left for every few buffers", async () => {
    using cwd = tempDir("bun-static-waves", {
      "main.mjs": `const make = n => { const a = []; for (let i = 0; i < n; i++) a.push({ id: i, tags: [i, i + 1], child: { v: i, w: null } }); return a; };
const state = { index: make(+process.argv[2]), lists: [], last: null };
function load() {
  for (let k = 0; k < 100; k++) state.lists.push(make(+process.argv[3]));
  for (const list of state.lists) list.length = 0;
  state.lists.length = 0;
}
load(), load(), load();
const start = process.cpuUsage();
for (let n = 0; n < 3000; n++) (state.last = new Uint8Array(5e5)).fill(n);
const { user, system } = process.cpuUsage(start);
console.log(user + system, state.index.length);`,
    });
    await build(cwd, "--without", "inference");
    // Only some sizes leave the crest where it matters.
    const times: number[] = [];
    for (const kept of ["30000", "40000", "54000"])
      for (let size = 500; size < 1500; size += 80)
        times.push(parseInt((await run(cwd, "./main", kept, `${size}`)).stdout));
    expect(Math.max(...times) / Math.min(...times)).toBeLessThan(6);
  }, 300_000);
});
