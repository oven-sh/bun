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
for (let n = 0; n < 3; n++) wave(+process.argv[2]);
let n = 0;
while (status("RssAnon") > status("VmHWM") / 4 && ++n < 2000) wave(5e4);
console.log(n < 2000);`,
    });
    await build(cwd, "--without", "inference");
    // With some sizes, enough gets old for another full collection anyway.
    for (let size = 15e5; size <= 22e5; size += 1e5)
      expect([size, (await run(cwd, "./main", `${size}`)).stdout]).toEqual([size, "true\n"]);
  }, 300_000);

  /** The sizes whose pages stay, however long the small waves after so many crests go on. */
  async function lastingSizes(crests: number, preloaded?: string) {
    using cwd = tempDir("bun-static-waves", {
      "main.mjs": `${WAVE}
for (let n = 0; n < +process.argv[3]; n++) wave(+process.argv[2]);
let n = 0;
while (status("RssAnon") > status("VmHWM") / 3 && ++n < 10000) wave(2e4);
console.log(n < 10000);`,
    });
    await build(cwd, "--without", "inference");
    if (preloaded) await run(cwd, "cc", "-shared", "-fPIC", join(import.meta.dir, preloaded), "-o", "first.so");
    const env = preloaded ? ["env", "LD_PRELOAD=./first.so"] : [];
    const sizes: number[] = [];
    for (let size = 56e4; size <= 70e4; size += 2e4)
      if ((await run(cwd, ...env, "./main", `${size}`, `${crests}`)).stdout !== "true\n") sizes.push(size);
    return sizes;
  }

  test("gives back the pages of crests that die young", async () => {
    expect(await lastingSizes(12)).toEqual([]);
  }, 300_000);

  test.skipIf(!Bun.which("cc"))(
    "gives back pages that have once come back, however fast the machine",
    async () => {
      expect(await lastingSizes(2, "scarcity/swift.c")).toEqual([]);
    },
    300_000,
  );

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

  /** For each wave of so many rows. The pacer goes by the clock, so on a busy machine only some runs show it. */
  async function expectFewerCollections(than: number, count: number, row: string) {
    using cwd = tempDir("bun-static-waves", {
      "main.mjs": `const state = { rows: [] };
for (let n = 0; n < 100; n++) {
  for (let id = 0; id < +process.argv[2]; id++) state.rows.push(${row});
  state.rows.length = 0;
}`,
    });
    await build(cwd, "--without", "inference");
    let least = Infinity;
    for (const end = Date.now() + 120_000; least >= than && Date.now() < end;)
      least = Math.min(least, (await run(cwd, "./main", `${count}`)).collections / 100);
    expect(least).toBeLessThan(than);
  }

  test("counts on the pages that it keeps because they have come back", async () => {
    const row = `{ id, tags: [id, n], text: ("row " + id).padEnd(100, "ab").toUpperCase() }`;
    await expectFewerCollections(13, 2e5, row);
  }, 300_000);

  test("counts on the pages of buffers if collections take much of the time", async () => {
    await expectFewerCollections(5.5, 1e4, "{ id, bytes: new Uint8Array(4000) }");
  }, 300_000);

  test("counts on free pages outside of the heap too", async () => {
    using cwd = tempDir("bun-static-waves", {
      "main.mjs": `const row = id => ({ id, name: "row " + id, tags: [id, id + 1] });
const rows = Array.from({ length: +process.argv[2] }, (_, id) => row(id));
let last;
for (let n = 0; n < 1e5; n++) {
  for (let k = 0; k < 10; k++) rows[((10 * n + k) * 7919) % rows.length] = row(n);
  (last = new Uint8Array(16384)).fill(n);
}
console.log(last[0]);`,
    });
    await build(cwd, "--without", "inference");
    // The rows have over an eighth of that memory, so the buffers go outside.
    const count = async (...variables: string[]) =>
      (await run(cwd, "env", "BUN_STATIC_MEMORY_MB=256", ...variables, "./main", "6e5")).collections;
    const inside: number[] = [];
    const outside: number[] = [];
    for (let n = 0; n < 3; n++) {
      inside.push(await count("BUN_STATIC_BYTES_INSIDE=1"));
      outside.push(await count());
    }
    expect(Math.min(...outside) / Math.max(...inside)).toBeLessThan(1.1);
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

test.skipIf(!hasTier || isASAN)(
  "JSON.parse does not keep the last document while it reads the next",
  async () => {
    using cwd = tempDir("bun-static-waves", {
      "main.mjs": `import { readFileSync } from "node:fs";
const peak = () => parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]);
const items = Array.from({ length: 1000 }, (_, id) => JSON.stringify({ id, tags: [[], [], [], []], at: { id } }) + ",");
const list = "[" + items.join("").repeat(100 + process.argv.length) + "0]";
const text = { list, nested: '{"page":{"items":' + list + "}}" }[process.argv[2]];
// Leaves the document all over the stack.
const visitors = [(a, b, c) => a === b && b === c];
for (let n = 0; n < 40; n++) visitors.push((a, b, c) => [a].some(item => visitors[n](item, b, c)) && a === b && b === c);
const steps = [() => visitors[40](...Array(3).fill(JSON.parse(text))), peak];
const start = steps[1]();
const peaks = [];
for (let n = 0; n < 12; n++) peaks.push(steps[n & 1]() - start);
console.log(peaks.at(-1) / peaks[1]);`,
    });
    await build(cwd, "--without", "inference");
    for (const kind of ["list", "nested"]) {
      const runs = await Promise.all([1, 2, 3].map(() => run(cwd, "./main", kind)));
      // Of the peak after six to that after one.
      expect(Math.min(...runs.map(({ stdout }) => parseFloat(stdout)))).toBeLessThan(2);
    }
  },
  300_000,
);

test.skipIf(!hasTier)(
  "the text that JSON.stringify is writing is not searched for references",
  async () => {
    using cwd = tempDir("bun-static-waves", {
      "main.mjs": `const texts = [];
for (let n = 0; n < +process.argv[2]; n++) {
  // It is the result as it is, or gets filled in, or stays a draft.
  const note = id => [() => "short", () => "€" + id, () => ("long " + id).padEnd(2000, "ab")][n % 3]();
  texts[n % 4] = JSON.stringify(Array.from({ length: 4000 }, (_, id) => ({ id, note: note(id) })));
  if (n > 2) console.log(JSON.parse(texts[(n + 1) % 4]).reduce((sum, { note }) => sum + note.length + note.charCodeAt(1), 0));
}`,
    });
    const inspected = ["env", "BUN_STATIC_INSPECT=1"];
    const cli = join(import.meta.dir, "../cli.ts");
    await run(cwd, ...inspected, bunExe(), cli, "main.mjs", "-o", "main", "--without", "inference");
    const { stdout } = await run(cwd, ...inspected, "./main", "12");
    expect(stdout).toBe((await run(cwd, bunExe(), "main.mjs", "12")).stdout);
  },
  300_000,
);

test.skipIf(!hasTier || isASAN)(
  "frequent collections do not fault their lists in each time",
  async () => {
    using cwd = tempDir("bun-static-waves", {
      "main.mjs": `const slots = Array.from({ length: 600 }, () => Array.from({ length: 100 }, () => ({ text: "", next: null })));
for (const row of slots) for (const slot of row) slot.next = row[0];
const state = { texts: ["", "", "", ""] };
const count = +process.argv[2];
// Each full collection lists all that the objects of the image refer to.
for (const row of slots) for (const slot of row) slot.text = "slot " + count;
const start = process.resourceUsage().minorPageFault;
for (let n = 0; n < count; n++) state.texts[n % 4] = slots[n % 600][0].next.text.repeat(30000).toUpperCase();
console.log((process.resourceUsage().minorPageFault - start) / count, state.texts.join().length);`,
    });
    await build(cwd);
    expect(parseFloat((await run(cwd, "./main", "3000")).stdout)).toBeLessThan(25);
  },
  300_000,
);
